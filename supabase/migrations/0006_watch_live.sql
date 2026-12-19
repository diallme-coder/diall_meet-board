-- SmartShare Classroom, stage 3: parents watching live sessions, live learning status.
--
-- * watch_session(code): a verified parent may enter a lesson or Study Circle session as an observer
--   when one of their linked children takes part in it. The professional and the child are notified.
-- * child_live_status(): per linked child, In session / Upcoming / Completed / Missed.

create or replace function private.child_in_meeting(_meeting uuid, _child uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.lessons l where l.meeting_id = _meeting and l.student_id = _child and l.status <> 'cancelled')
      or exists (select 1 from public.study_circles c join public.circle_members m on m.circle_id = c.id
                 where c.meeting_id = _meeting and m.student_id = _child and m.status = 'active');
$$;

create or replace function public.watch_session(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.meetings; uid uuid := (select auth.uid()); kids uuid[]; nm text; k uuid;
begin
  if uid is null then return jsonb_build_object('status', 'signin'); end if;
  if not public.is_active_user() or not public.has_role('parent') then return jsonb_build_object('status', 'denied'); end if;
  select * into m from public.meetings where code = p_code and kind in ('lesson', 'circle');
  if not found then return jsonb_build_object('status', 'denied'); end if;
  select coalesce(array_agg(l.student_id), '{}') into kids
    from public.parent_links l join public.profiles s on s.id = l.student_id
   where l.parent_id = uid and s.status = 'active' and private.child_in_meeting(m.id, l.student_id);
  if cardinality(kids) = 0 then return jsonb_build_object('status', 'denied'); end if;

  nm := (select full_name from public.profiles where id = uid);
  perform private.notify(m.host_id, 'parent_observing', coalesce(nullif(nm, ''), 'A parent') || ' is watching ' || m.title,
    'They joined as an observer with microphone and camera off.', '', null,
    'watch:' || m.id || ':' || uid || ':' || to_char(now(), 'YYYYMMDDHH24'));
  foreach k in array kids loop
    perform private.notify(k, 'parent_observing', 'Your parent is watching ' || m.title,
      coalesce(nullif(nm, ''), 'Your parent') || ' joined as an observer.', '', null,
      'watch:' || m.id || ':' || uid || ':' || to_char(now(), 'YYYYMMDDHH24'));
  end loop;
  perform public.audit('session.watch', kids[1], jsonb_build_object('meeting', m.id));
  return jsonb_build_object('status', 'allowed', 'title', m.title, 'host', false, 'observer', true,
    'children', (select jsonb_agg(full_name) from public.profiles where id = any(kids)));
end $$;

-- Live Learning Status for each linked child.
create or replace function public.child_live_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  with kids as (
    select l.student_id as id, p.full_name from public.parent_links l join public.profiles p on p.id = l.student_id
     where l.parent_id = (select auth.uid()) and public.has_role('parent') and p.status = 'active'
  ),
  live as (
    select distinct on (a.user_id) a.user_id, m.code, m.title, a.joined_at
      from public.session_attendance a join public.meetings m on m.id = a.meeting_id
     where a.user_id in (select id from kids) and a.left_at is null and a.last_seen > now() - interval '3 minutes'
       and m.kind in ('lesson', 'circle')
     order by a.user_id, a.joined_at desc
  ),
  nxt as (
    select distinct on (l.student_id) l.student_id, l.title, l.starts_at from public.lessons l
     where l.student_id in (select id from kids) and l.status = 'scheduled' and l.starts_at > now() - interval '15 minutes'
     order by l.student_id, l.starts_at
  ),
  last_lesson as (
    select distinct on (l.student_id) l.student_id, l.title, l.starts_at, l.meeting_id,
           exists (select 1 from public.session_attendance a where a.meeting_id = l.meeting_id and a.user_id = l.student_id
                   and a.joined_at >= l.starts_at - interval '30 minutes') as attended
      from public.lessons l
     where l.student_id in (select id from kids) and l.status <> 'cancelled' and l.starts_at <= now() - interval '15 minutes'
     order by l.student_id, l.starts_at desc
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', k.id, 'name', k.full_name,
    'status', case when lv.user_id is not null then 'in_session'
                   when n.student_id is not null then 'upcoming'
                   when ll.student_id is not null and not ll.attended then 'missed'
                   when ll.student_id is not null then 'completed'
                   else 'none' end,
    'title', coalesce(lv.title, n.title, ll.title),
    'at', coalesce(lv.joined_at, n.starts_at, ll.starts_at),
    'code', lv.code) order by k.full_name), '[]'::jsonb)
  from kids k
  left join live lv on lv.user_id = k.id
  left join nxt n on n.student_id = k.id
  left join last_lesson ll on ll.student_id = k.id;
$$;

-- Session-started alerts now open the parent overview, where Watch Live is.
create or replace function public.session_presence(p_code text, _event text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); m public.meetings; att public.session_attendance; kid boolean; nm text; day text;
begin
  if uid is null or _event not in ('join', 'ping', 'leave') then return; end if;
  select * into m from public.meetings where code = p_code;
  if not found then return; end if;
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
      nm || ' is in a live session now. Open your dashboard to watch live.', '#parent/home', 'start:' || m.id || ':' || uid || ':' || day);
  end if;
end $$;

revoke execute on function public.watch_session(text) from public, anon;
revoke execute on function public.child_live_status() from public, anon;
revoke execute on function public.session_presence(text, text) from public, anon;
grant execute on function public.watch_session(text) to authenticated;
grant execute on function public.child_live_status() to authenticated;
grant execute on function public.session_presence(text, text) to authenticated;
revoke execute on function private.child_in_meeting(uuid, uuid) from public, anon;
grant execute on function private.child_in_meeting(uuid, uuid) to authenticated;
