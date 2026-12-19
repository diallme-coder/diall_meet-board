-- SmartShare Classroom, stage 2: notifications, attendance, reminders.
--
-- * notifications: one row per person per event (deduplicated by dedupe_key).
-- * notification_deliveries: outbox for email / push / SMS, sent by the notify-dispatch Edge Function.
-- * session_attendance: who was in which session and when (drives started/ended/missed alerts).
-- * pg_cron runs reminders (30 minutes before), missed-session checks and the dispatcher.
-- Notifications go only to the person themselves and to verified (linked) parents.
-- Links in notifications point into the signed-in app, never to a meeting code.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

alter table public.profiles add column if not exists phone text check (phone ~ '^\+[1-9][0-9]{6,14}$');

create table public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (char_length(kind) <= 40),
  title text not null check (char_length(title) <= 200),
  body text not null default '' check (char_length(body) <= 1000),
  link text not null default '' check (link ~ '^(#[a-z_]+(/[a-z_]+)?)?$'),
  child_id uuid references public.profiles (id) on delete set null,
  dedupe_key text check (char_length(dedupe_key) <= 200),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create unique index notifications_dedupe on public.notifications (user_id, dedupe_key) where dedupe_key is not null;
create index on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
create policy "notifications: own read" on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications: own mark read" on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications: own delete" on public.notifications for delete to authenticated using (user_id = (select auth.uid()));
revoke insert, update on public.notifications from authenticated, anon;
grant update (read_at) on public.notifications to authenticated;

create table public.notification_prefs (
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (char_length(kind) <= 40),
  in_app boolean not null default true,
  email boolean not null default true,
  push boolean not null default true,
  sms boolean not null default false,
  primary key (user_id, kind)
);
alter table public.notification_prefs enable row level security;
create policy "prefs: own" on public.notification_prefs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  user_agent text not null default '' check (char_length(user_agent) <= 300),
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create policy "push: own read" on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));
create policy "push: own add" on public.push_subscriptions for insert to authenticated with check (user_id = (select auth.uid()));
create policy "push: own remove" on public.push_subscriptions for delete to authenticated using (user_id = (select auth.uid()));
revoke update on public.push_subscriptions from authenticated, anon;

create table public.notification_deliveries (
  id bigint generated always as identity primary key,
  notification_id bigint not null references public.notifications (id) on delete cascade,
  channel text not null check (channel in ('email', 'push', 'sms')),
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  last_error text not null default '' check (char_length(last_error) <= 500),
  created_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  unique (notification_id, channel)
);
create index on public.notification_deliveries (status, created_at);
alter table public.notification_deliveries enable row level security; -- no policies: Edge Function only
revoke all on public.notification_deliveries from authenticated, anon;

create table public.session_attendance (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  joined_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  left_at timestamptz
);
create index on public.session_attendance (meeting_id, user_id);
create index on public.session_attendance (user_id, joined_at desc);
create index on public.session_attendance (left_at) where left_at is null;
alter table public.session_attendance enable row level security;
create policy "attendance: own, parents and host read" on public.session_attendance for select to authenticated
  using (user_id = (select auth.uid()) or private.is_parent_of(user_id) or public.is_meeting_host(meeting_id));
revoke insert, update, delete on public.session_attendance from authenticated, anon;

-- ---------------------------------------------------------------- creating notifications
create or replace function private.notify(_user uuid, _kind text, _title text, _body text, _link text, _child uuid, _dedupe text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  pr public.notification_prefs; nid bigint; p public.profiles;
begin
  select * into p from public.profiles where id = _user;
  if not found or p.status <> 'active' then return; end if;
  select * into pr from public.notification_prefs where user_id = _user and kind = _kind;
  if not found then pr.in_app := true; pr.email := true; pr.push := true; pr.sms := false; end if;
  if not (pr.in_app or pr.email or pr.push or pr.sms) then return; end if;

  insert into public.notifications (user_id, kind, title, body, link, child_id, dedupe_key, read_at)
  values (_user, _kind, left(_title, 200), left(coalesce(_body, ''), 1000), coalesce(_link, ''), _child, _dedupe,
          case when pr.in_app then null else now() end)
  on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing
  returning id into nid;
  if nid is null then return; end if; -- duplicate

  if pr.email and p.email <> '' then
    insert into public.notification_deliveries (notification_id, channel) values (nid, 'email');
  end if;
  if pr.push and exists (select 1 from public.push_subscriptions where user_id = _user) then
    insert into public.notification_deliveries (notification_id, channel) values (nid, 'push');
  end if;
  if pr.sms and p.phone is not null then
    insert into public.notification_deliveries (notification_id, channel) values (nid, 'sms');
  end if;
end $$;

-- Notify every active, linked parent of a student.
create or replace function private.notify_parents(_student uuid, _kind text, _title text, _body text, _link text, _dedupe text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select l.parent_id from public.parent_links l
           where l.student_id = _student and private.user_has_role(l.parent_id, 'parent') loop
    perform private.notify(r.parent_id, _kind, _title, _body, _link, _student, _dedupe);
  end loop;
end $$;

create or replace function private.first_name(_u uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(split_part(btrim(full_name), ' ', 1), ''), 'Your child') from public.profiles where id = _u;
$$;

-- ---------------------------------------------------------------- attendance from the meeting page
-- _event: join | ping | leave. Only about yourself, only for meetings you may enter.
create or replace function public.session_presence(p_code text, _event text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); m public.meetings; att public.session_attendance; kid boolean; nm text; day text;
begin
  if uid is null or _event not in ('join', 'ping', 'leave') then return; end if;
  select * into m from public.meetings where code = p_code;
  if not found then return; end if; -- quick rooms aren't tracked
  if not (m.host_id = uid or exists (select 1 from public.meeting_participants where meeting_id = m.id and user_id = uid)) then return; end if;

  select * into att from public.session_attendance
   where meeting_id = m.id and user_id = uid and left_at is null and last_seen > now() - interval '3 minutes'
   order by joined_at desc limit 1;
  kid := m.kind in ('lesson', 'circle') and m.host_id <> uid and private.user_has_role(uid, 'student');
  nm := private.first_name(uid);
  day := to_char(now() at time zone 'utc', 'YYYYMMDD');

  if _event = 'leave' then
    if att.id is not null then
      update public.session_attendance set left_at = now(), last_seen = now() where id = att.id;
      if kid then
        perform private.notify_parents(uid, 'session_ended', nm || ' left ' || m.title,
          'The session ended for ' || nm || ' at ' || to_char(now() at time zone 'utc', 'HH24:MI') || ' UTC.', '#parent/progress',
          'end:' || m.id || ':' || uid || ':' || to_char(now(), 'YYYYMMDDHH24'));
      end if;
    end if;
    return;
  end if;

  if att.id is not null then
    update public.session_attendance set last_seen = now() where id = att.id;
    return;
  end if;
  insert into public.session_attendance (meeting_id, user_id) values (m.id, uid);
  if kid and _event = 'join' then
    perform private.notify_parents(uid, 'session_started', nm || ' joined ' || m.title,
      nm || ' is in a live session now.', '#parent/progress', 'start:' || m.id || ':' || uid || ':' || day);
  end if;
end $$;

-- ---------------------------------------------------------------- triggers for academic events
create or replace function private.on_homework_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare nm text := private.first_name(new.student_id);
begin
  perform private.notify_parents(new.student_id, 'homework_submitted', nm || ' submitted homework',
    '“' || new.title || '”' || case when new.tutor_id is not null then ' was sent to their professional.' else ' was uploaded.' end,
    '#parent/progress', 'hw:' || new.id);
  if new.tutor_id is not null then
    perform private.notify(new.tutor_id, 'homework_submitted', 'New homework from ' || nm, '“' || new.title || '” is ready for feedback.',
      '#tutor/homework', null, 'hw:' || new.id);
  end if;
  return new;
end $$;
create trigger homework_notify after insert on public.homework for each row execute function private.on_homework_insert();

create or replace function private.on_homework_feedback()
returns trigger language plpgsql security definer set search_path = '' as $$
declare nm text := private.first_name(new.student_id);
begin
  if new.feedback <> '' and new.feedback is distinct from old.feedback then
    perform private.notify(new.student_id, 'homework_reviewed', 'Feedback on “' || new.title || '”', left(new.feedback, 300),
      '#student/homework', null, 'fb:' || new.id || ':' || md5(new.feedback));
    perform private.notify_parents(new.student_id, 'homework_reviewed', 'Feedback for ' || nm, '“' || new.title || '”: ' || left(new.feedback, 300),
      '#parent/progress', 'fb:' || new.id || ':' || md5(new.feedback));
  end if;
  return new;
end $$;
create trigger homework_feedback_notify after update of feedback on public.homework for each row execute function private.on_homework_feedback();

create or replace function private.on_circle_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.study_circles; nm text := private.first_name(new.student_id);
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
  select * into c from public.study_circles where id = new.circle_id;
  if new.status = 'pending_parent' then
    perform private.notify_parents(new.student_id, 'approval_needed', 'Approve a Study Circle for ' || nm,
      'A professional invited ' || nm || ' to “' || c.name || '” (' || c.subject || ').', '#parent/circles',
      'circle:' || new.circle_id || ':' || new.student_id || ':' || extract(epoch from new.created_at)::bigint);
  elsif new.status = 'pending_student' then
    perform private.notify(new.student_id, 'circle_invite', 'Study Circle invitation', 'You were invited to “' || c.name || '” (' || c.subject || ').',
      '#student/circles', null, 'circle:' || new.circle_id || ':' || extract(epoch from new.created_at)::bigint);
  elsif new.status = 'active' then
    perform private.notify(new.student_id, 'circle_invite', 'You joined “' || c.name || '”', 'Open My Study Circles to join sessions.',
      '#student/circles', null, 'circle-on:' || new.circle_id || ':' || extract(epoch from coalesce(new.decided_at, now()))::bigint);
  end if;
  return new;
end $$;
create trigger circle_member_notify after insert or update of status on public.circle_members for each row execute function private.on_circle_member();

create or replace function private.on_link_request()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify(new.student_id, 'link_request', 'A parent wants to link your account',
    'Open My parents to confirm or decline.', '#student/family', null, 'link:' || new.id);
  return new;
end $$;
create trigger link_request_notify after insert on public.parent_link_requests for each row execute function private.on_link_request();

create or replace function private.on_tutor_review()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> old.status and new.status in ('approved', 'rejected') then
    perform private.notify(new.user_id, 'account', case when new.status = 'approved' then 'You''re approved as a Professional (Tutor)' else 'Your professional application was not approved' end,
      coalesce(nullif(new.review_note, ''), case when new.status = 'approved' then 'Sign in again to see your Professional dashboard.' else 'Contact an admin if you have questions.' end),
      '', null, 'app:' || new.id);
  end if;
  return new;
end $$;
create trigger tutor_review_notify after update of status on public.tutor_applications for each row execute function private.on_tutor_review();

-- ---------------------------------------------------------------- scheduled jobs
create or replace function private.run_notification_jobs()
returns void language plpgsql security definer set search_path = '' as $$
declare r record; nm text;
begin
  -- 1. Close attendance that stopped pinging (closed tab, lost connection).
  for r in update public.session_attendance a set left_at = a.last_seen
            where a.left_at is null and a.last_seen < now() - interval '3 minutes'
            returning a.* loop
    if private.user_has_role(r.user_id, 'student') and exists (select 1 from public.meetings m where m.id = r.meeting_id and m.kind in ('lesson', 'circle') and m.host_id <> r.user_id) then
      nm := private.first_name(r.user_id);
      perform private.notify_parents(r.user_id, 'session_ended', nm || ' left ' || (select title from public.meetings where id = r.meeting_id),
        'The session ended for ' || nm || '.', '#parent/progress', 'end:' || r.meeting_id || ':' || r.user_id || ':' || to_char(r.last_seen, 'YYYYMMDDHH24'));
    end if;
  end loop;

  -- 2. Reminders 30 minutes before scheduled lessons.
  for r in select l.* from public.lessons l
            where l.status = 'scheduled' and l.starts_at between now() + interval '20 minutes' and now() + interval '35 minutes' loop
    nm := private.first_name(r.student_id);
    perform private.notify(r.student_id, 'lesson_reminder', 'Lesson in 30 minutes', '“' || r.title || '” starts soon.', '#student/lessons', null, 'remind:' || r.id);
    perform private.notify(r.tutor_id, 'lesson_reminder', 'Lesson in 30 minutes', '“' || r.title || '” with ' || nm || ' starts soon.', '#tutor/lessons', null, 'remind:' || r.id);
    perform private.notify_parents(r.student_id, 'lesson_reminder', nm || '''s lesson starts in 30 minutes', '“' || r.title || '”.', '#parent/progress', 'remind:' || r.id);
  end loop;

  -- 3. Missed lessons: 15 minutes past the start, the student never joined.
  for r in select l.* from public.lessons l
            where l.status = 'scheduled' and l.meeting_id is not null
              and l.starts_at between now() - interval '6 hours' and now() - interval '15 minutes'
              and not exists (select 1 from public.session_attendance a where a.meeting_id = l.meeting_id and a.user_id = l.student_id
                              and a.joined_at >= l.starts_at - interval '30 minutes') loop
    nm := private.first_name(r.student_id);
    perform private.notify_parents(r.student_id, 'session_missed', nm || ' missed a lesson', '“' || r.title || '” started at ' || to_char(r.starts_at at time zone 'utc', 'HH24:MI') || ' UTC and ' || nm || ' didn''t join.', '#parent/progress', 'missed:' || r.id);
    perform private.notify(r.student_id, 'session_missed', 'You missed a lesson', '“' || r.title || '”. Talk to your professional to reschedule.', '#student/lessons', null, 'missed:' || r.id);
    perform private.notify(r.tutor_id, 'session_missed', nm || ' didn''t join', '“' || r.title || '”.', '#tutor/lessons', null, 'missed:' || r.id);
  end loop;

  -- 4. Deliveries stuck in "sending" go back to the queue; old finished ones are trimmed.
  update public.notification_deliveries set status = 'pending' where status = 'sending' and claimed_at < now() - interval '10 minutes';
  delete from public.notification_deliveries where status in ('sent', 'skipped', 'failed') and created_at < now() - interval '30 days';
  delete from public.notifications where created_at < now() - interval '180 days';
end $$;

-- ---------------------------------------------------------------- dispatcher API (service role only)
create or replace function public.claim_deliveries(_limit int default 50)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare out jsonb;
begin
  with c as (
    update public.notification_deliveries d set status = 'sending', attempts = d.attempts + 1, claimed_at = now()
     where d.id in (select id from public.notification_deliveries where status = 'pending' order by created_at limit least(_limit, 200) for update skip locked)
     returning d.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'channel', c.channel, 'attempts', c.attempts,
      'title', n.title, 'body', n.body, 'link', n.link, 'kind', n.kind,
      'email', p.email, 'name', p.full_name, 'phone', p.phone,
      'subs', case when c.channel = 'push' then (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
                                                  from public.push_subscriptions s where s.user_id = n.user_id) end)), '[]'::jsonb)
    into out
  from c join public.notifications n on n.id = c.notification_id join public.profiles p on p.id = n.user_id;
  return out;
end $$;

create or replace function public.finish_delivery(_id bigint, _ok boolean, _error text default '', _skip boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.notification_deliveries
     set status = case when _skip then 'skipped' when _ok then 'sent' when attempts >= 3 then 'failed' else 'pending' end,
         last_error = left(coalesce(_error, ''), 500), sent_at = case when _ok then now() end
   where id = _id;
end $$;

create or replace function public.drop_push_subscription(_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where id = _id;
$$;

-- Wake the dispatcher only when there is something to send.
create or replace function private.kick_dispatch()
returns void language plpgsql security definer set search_path = '' as $$
declare secret text;
begin
  if not exists (select 1 from public.notification_deliveries where status = 'pending') then return; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'dispatch_secret';
  if secret is null then return; end if;
  perform net.http_post(
    url := 'https://jictreknoeqqfnzwzpvy.supabase.co/functions/v1/notify-dispatch',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-dispatch-secret', secret),
    body := '{}'::jsonb, timeout_milliseconds := 30000);
end $$;

-- ---------------------------------------------------------------- user settings
create or replace function public.set_phone(_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare ph text := nullif(regexp_replace(coalesce(_phone, ''), '[\s().-]', '', 'g'), '');
begin
  if ph is not null and ph !~ '^\+[1-9][0-9]{6,14}$' then raise exception 'Enter the number with country code, like +12125551234.'; end if;
  update public.profiles set phone = ph where id = (select auth.uid());
  if ph is null then update public.notification_prefs set sms = false where user_id = (select auth.uid()); end if;
end $$;

create or replace function public.unread_count()
returns int language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.notifications where user_id = (select auth.uid()) and read_at is null;
$$;

create or replace function public.mark_all_read()
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where user_id = (select auth.uid()) and read_at is null;
$$;

-- ---------------------------------------------------------------- privileges and schedule
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_super_admin(text) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.handle_user_email_change() from authenticated;
revoke execute on function public.audit(text, uuid, jsonb) from authenticated;
revoke execute on function public.claim_deliveries(int) from authenticated;
revoke execute on function public.finish_delivery(bigint, boolean, text, boolean) from authenticated;
revoke execute on function public.drop_push_subscription(uuid) from authenticated;
grant execute on function public.claim_deliveries(int) to service_role;
grant execute on function public.finish_delivery(bigint, boolean, text, boolean) to service_role;
grant execute on function public.drop_push_subscription(uuid) to service_role;
grant execute on function public.join_meeting(text) to anon;
grant execute on function public.list_tutors() to anon;
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
-- Trigger and job functions are never called directly by users.
revoke execute on function private.notify(uuid, text, text, text, text, uuid, text) from authenticated;
revoke execute on function private.notify_parents(uuid, text, text, text, text, text) from authenticated;
revoke execute on function private.run_notification_jobs() from authenticated;
revoke execute on function private.kick_dispatch() from authenticated;

select cron.schedule('ssc-notification-jobs', '*/5 * * * *', 'select private.run_notification_jobs()');
select cron.schedule('ssc-dispatch', '* * * * *', 'select private.kick_dispatch()');
