-- Stage 6: school levels, parental consent for children under 13, family plans.
--
-- * profiles.grade_level: elementary, middle, high or college. Shapes dashboards and the AI tutor.
--   Protections never depend on it; they depend on the birth date.
-- * Children under 13 (or with no birth date) need a linked parent's recorded consent
--   before they can join Study Circles, sessions or use the AI tutor. private.has_parent()
--   now includes that check, so every existing gate (circle activation, joining sessions)
--   enforces it.
-- * New links for children under 13 start with the AI tutor and chat switched off.
-- * Plans can include several children with a price for each extra child; subscriptions
--   record how many children they cover. Parents and adult students can request a plan.

-- ---------------------------------------------------------------- school level
alter table public.profiles add column if not exists grade_level text
  check (grade_level in ('elementary', 'middle', 'high', 'college'));

create or replace function private.is_child(_u uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.birth_date > (current_date - interval '13 years')::date from public.profiles p where p.id = _u), true);
$$;
revoke execute on function private.is_child(uuid) from public, anon;
grant execute on function private.is_child(uuid) to authenticated;

create or replace function public.set_grade_level(_level text, _student uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare target uuid := coalesce(_student, (select auth.uid()));
begin
  if _level is not null and _level not in ('elementary', 'middle', 'high', 'college') then raise exception 'Choose elementary, middle school, high school or college.'; end if;
  if target <> (select auth.uid()) and not private.is_parent_of(target) then
    raise exception 'Only the student or a linked parent can change this.' using errcode = '42501';
  end if;
  update public.profiles set grade_level = _level, updated_at = now() where id = target;
end $$;
revoke execute on function public.set_grade_level(text, uuid) from public, anon;
grant execute on function public.set_grade_level(text, uuid) to authenticated;

-- Sign-up stores the level the student picked.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted text := coalesce(meta ->> 'account_type', 'student');
  subj text[];
  bd date;
  lvl text := meta ->> 'grade_level';
begin
  if wanted = 'professional' then wanted := 'tutor'; end if;
  if wanted not in ('student', 'parent', 'tutor') then wanted := 'student'; end if;
  if lvl not in ('elementary', 'middle', 'high', 'college') or wanted <> 'student' then lvl := null; end if;
  begin
    bd := (meta ->> 'birth_date')::date;
    if bd > (current_date - interval '4 years')::date or bd < date '1900-01-02' then bd := null; end if;
  exception when others then bd := null;
  end;

  insert into public.profiles (id, email, full_name, birth_date, grade_level)
  values (new.id, coalesce(new.email, ''), left(coalesce(meta ->> 'full_name', meta ->> 'name', ''), 80), bd, lvl);

  if wanted = 'tutor' then
    select coalesce(array_agg(x), '{}') into subj
      from (select jsonb_array_elements_text(case when jsonb_typeof(meta -> 'subjects') = 'array' then meta -> 'subjects' else '[]'::jsonb end) as x limit 15) t;
    insert into public.tutor_applications (user_id, subjects, qualifications)
    values (new.id, public.clean_subjects(subj), left(coalesce(meta ->> 'qualifications', ''), 2000));
  else
    insert into public.user_roles (user_id, role) values (new.id, wanted::public.app_role);
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- parental consent
create table public.parent_consents (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  version text not null check (char_length(version) between 1 and 20),
  consented_at timestamptz not null default now(),
  withdrawn_at timestamptz
);
create unique index parent_consents_one_active on public.parent_consents (parent_id, student_id) where withdrawn_at is null;
alter table public.parent_consents enable row level security;
create policy "consents: parent and child read" on public.parent_consents for select to authenticated
  using (parent_id = (select auth.uid()) or student_id = (select auth.uid()));
revoke insert, update, delete on public.parent_consents from anon, authenticated;

create or replace function private.has_consent(_u uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.parent_consents c
                 join public.parent_links l on l.parent_id = c.parent_id and l.student_id = c.student_id
                 join public.profiles p on p.id = c.parent_id
                 where c.student_id = _u and c.withdrawn_at is null and p.status = 'active');
$$;
revoke execute on function private.has_consent(uuid) from public, anon;
grant execute on function private.has_consent(uuid) to authenticated;

-- A linked, active parent, and for children under 13 that parent's consent.
create or replace function private.has_parent(_u uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.parent_links l join public.profiles p on p.id = l.parent_id
                 where l.student_id = _u and p.status = 'active')
     and (not private.is_child(_u) or private.has_consent(_u));
$$;

create or replace function public.give_consent(_student uuid, _version text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_student) then raise exception 'Only a linked parent can give consent.' using errcode = '42501'; end if;
  if coalesce(_version, '') = '' then raise exception 'Missing consent version.'; end if;
  if exists (select 1 from public.parent_consents where parent_id = (select auth.uid()) and student_id = _student and withdrawn_at is null) then return; end if;
  insert into public.parent_consents (parent_id, student_id, version) values ((select auth.uid()), _student, left(_version, 20));
  perform public.audit('family.consent', _student, jsonb_build_object('version', _version));
  perform private.notify(_student, 'account', 'Your parent gave permission', 'You can now use Study Circles and lessons your parent approves.', '', null, 'consent-' || _student || '-' || extract(epoch from now())::bigint);
end $$;

create or replace function public.withdraw_consent(_student uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_student) then raise exception 'Only a linked parent can do this.' using errcode = '42501'; end if;
  update public.parent_consents set withdrawn_at = now() where parent_id = (select auth.uid()) and student_id = _student and withdrawn_at is null;
  perform public.audit('family.consent_withdrawn', _student, '{}'::jsonb);
end $$;

-- Privacy summary: for parents, one row per child; for students, their own row.
create or replace function public.family_privacy()
returns table (id uuid, full_name text, relation text, age_band text, grade_level text, needs_consent boolean, consented boolean,
               consented_at timestamptz, consent_version text, allow_ai boolean, allow_chat boolean)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, case when p.id = (select auth.uid()) then 'self' else 'child' end,
         case when p.birth_date is null then 'unknown' when private.is_child(p.id) then 'under_13' when private.is_minor(p.id) then 'teen' else 'adult' end,
         p.grade_level, private.is_child(p.id), private.has_consent(p.id),
         (select max(c.consented_at) from public.parent_consents c where c.student_id = p.id and c.withdrawn_at is null),
         (select c.version from public.parent_consents c where c.student_id = p.id and c.withdrawn_at is null order by c.consented_at desc limit 1),
         coalesce(s.allow_ai, true), coalesce(s.allow_chat, true)
  from public.profiles p left join public.child_settings s on s.student_id = p.id
  where p.id = (select auth.uid()) or p.id in (select l.student_id from public.parent_links l where l.parent_id = (select auth.uid()));
$$;
revoke execute on function public.give_consent(uuid, text), public.withdraw_consent(uuid), public.family_privacy() from public, anon;
grant execute on function public.give_consent(uuid, text), public.withdraw_consent(uuid), public.family_privacy() to authenticated;

-- New links for children under 13 start with AI and chat off.
create or replace function public.respond_link_request(_request uuid, _accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.parent_link_requests; young boolean;
begin
  select * into r from public.parent_link_requests where id = _request and status = 'pending' for update;
  if not found then raise exception 'This request is no longer waiting.'; end if;
  if r.parent_id = (select auth.uid()) then
    update public.parent_link_requests set status = 'cancelled', decided_at = now() where id = _request;
    return;
  end if;
  if r.student_id <> (select auth.uid()) then raise exception 'Not your request.' using errcode = '42501'; end if;
  update public.parent_link_requests set status = case when _accept then 'accepted' else 'declined' end, decided_at = now() where id = _request;
  if _accept then
    young := private.is_child(r.student_id);
    insert into public.parent_links (parent_id, student_id) values (r.parent_id, r.student_id) on conflict do nothing;
    insert into public.child_settings (student_id, updated_by, allow_ai, allow_chat)
    values (r.student_id, r.parent_id, not young, not young) on conflict do nothing;
    perform public.audit('family.link', r.student_id, jsonb_build_object('parent', r.parent_id));
    if young then
      perform private.notify(r.parent_id, 'approval_needed', 'Give permission for ' || private.first_name(r.student_id),
        'Children under 13 need a parent''s permission before using SmartShare. Open My children to review and give consent.', '#parent/children', r.student_id, 'consent-needed-' || r.student_id);
    end if;
  end if;
end $$;

-- No phone numbers for children under 13 (data minimization).
create or replace function public.set_phone(_phone text)
returns void language plpgsql security definer set search_path = '' as $$
declare ph text := nullif(regexp_replace(coalesce(_phone, ''), '[\s().-]', '', 'g'), '');
begin
  if ph is not null and private.user_has_role((select auth.uid()), 'student') and private.is_child((select auth.uid())) then
    raise exception 'Phone numbers aren''t collected for students under 13.';
  end if;
  if ph is not null and ph !~ '^\+[1-9][0-9]{6,14}$' then raise exception 'Enter the number with country code, like +12125551234.'; end if;
  update public.profiles set phone = ph where id = (select auth.uid());
  if ph is null then update public.notification_prefs set sms = false where user_id = (select auth.uid()); end if;
end $$;

-- AI tutor: children under 13 also need consent.
create or replace function public.ai_tutor_begin()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.platform_settings; n int; minor boolean;
begin
  if uid is null or not public.is_active_user() then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  select * into s from public.platform_settings where id;
  if not s.ai_tutor_enabled then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  minor := private.is_restricted_student(uid);
  if minor and not private.has_parent(uid) then return jsonb_build_object('ok', false, 'reason', 'parent'); end if;
  if minor and coalesce((select allow_ai from public.child_settings where student_id = uid), true) = false then
    return jsonb_build_object('ok', false, 'reason', 'parent');
  end if;
  insert into public.ai_usage (user_id, day, count) values (uid, current_date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1
  where public.ai_usage.count < s.ai_daily_limit
  returning count into n;
  if n is null or n > s.ai_daily_limit then return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', s.ai_daily_limit); end if;
  return jsonb_build_object('ok', true, 'remaining', s.ai_daily_limit - n, 'young', minor,
    'level', (select grade_level from public.profiles where id = uid), 'child', private.is_child(uid));
end $$;

-- ---------------------------------------------------------------- family plans
alter table public.subscriptions add column if not exists seats int check (seats between 1 and 20);

create or replace function private.plan_price(_plan jsonb, _children int)
returns int language sql immutable set search_path = '' as $$
  select (coalesce((_plan->>'price_cents')::int, 0)
          + greatest(0, coalesce(_children, 1) - coalesce((_plan->>'included_children')::int, 1)) * coalesce((_plan->>'extra_child_cents')::int, 0));
$$;

create or replace function public.update_platform_settings(_s jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p jsonb; f jsonb; changed text[] := '{}'; k text;
begin
  perform public.assert_staff(true);
  if _s is null or jsonb_typeof(_s) <> 'object' then raise exception 'Nothing to save.'; end if;
  for k in select jsonb_object_keys(_s) loop
    if k not in ('announcement', 'tutor_applications_open', 'ai_tutor_enabled', 'ai_daily_limit', 'payments_enabled', 'currency', 'support_email', 'plans') then
      raise exception 'Unknown setting: %', k;
    end if;
    changed := changed || k;
  end loop;
  if _s ? 'plans' then
    if jsonb_typeof(_s->'plans') <> 'array' or jsonb_array_length(_s->'plans') not between 1 and 6 then raise exception 'Add between 1 and 6 plans.'; end if;
    for p in select * from jsonb_array_elements(_s->'plans') loop
      if coalesce(p->>'id', '') !~ '^[a-z0-9_-]{1,20}$' then raise exception 'Each plan needs a short id (lowercase letters, numbers, - or _).'; end if;
      if char_length(coalesce(p->>'name', '')) not between 1 and 40 then raise exception 'Each plan needs a name up to 40 characters.'; end if;
      if jsonb_typeof(p->'price_cents') <> 'number' or (p->>'price_cents')::numeric not between 0 and 1000000 or (p->>'price_cents')::numeric <> trunc((p->>'price_cents')::numeric) then
        raise exception 'Plan prices must be whole cents from 0 to 1,000,000.';
      end if;
      if coalesce(p->>'interval', '') not in ('month', 'year') then raise exception 'Plan interval must be month or year.'; end if;
      if coalesce(p->>'audience', 'any') not in ('any', 'family', 'student', 'professional') then raise exception 'Plan audience must be family, student, professional or any.'; end if;
      if p ? 'included_children' and (jsonb_typeof(p->'included_children') <> 'number' or (p->>'included_children')::numeric not between 1 and 20) then raise exception 'Children included must be 1 to 20.'; end if;
      if p ? 'max_children' and (jsonb_typeof(p->'max_children') <> 'number' or (p->>'max_children')::numeric not between 1 and 20) then raise exception 'Maximum children must be 1 to 20.'; end if;
      if p ? 'extra_child_cents' and (jsonb_typeof(p->'extra_child_cents') <> 'number' or (p->>'extra_child_cents')::numeric not between 0 and 1000000) then raise exception 'Price per extra child must be 0 to 1,000,000 cents.'; end if;
      if coalesce((p->>'max_children')::int, 20) < coalesce((p->>'included_children')::int, 1) then raise exception 'Maximum children can''t be less than children included.'; end if;
      if jsonb_typeof(p->'features') <> 'array' or jsonb_array_length(p->'features') > 8 then raise exception 'Each plan can list up to 8 features.'; end if;
      for f in select * from jsonb_array_elements(p->'features') loop
        if jsonb_typeof(f) <> 'string' or char_length(f #>> '{}') not between 1 and 80 then raise exception 'Plan features must be short text.'; end if;
      end loop;
    end loop;
    if (select count(distinct x->>'id') from jsonb_array_elements(_s->'plans') x) <> jsonb_array_length(_s->'plans') then
      raise exception 'Plan ids must be different.';
    end if;
  end if;
  if _s ? 'support_email' and coalesce(_s->>'support_email', '') <> '' and _s->>'support_email' !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid support email or leave it empty.';
  end if;

  update public.platform_settings set
    announcement = case when _s ? 'announcement' then btrim(coalesce(_s->>'announcement', '')) else announcement end,
    tutor_applications_open = case when _s ? 'tutor_applications_open' then (_s->>'tutor_applications_open')::boolean else tutor_applications_open end,
    ai_tutor_enabled = case when _s ? 'ai_tutor_enabled' then (_s->>'ai_tutor_enabled')::boolean else ai_tutor_enabled end,
    ai_daily_limit = case when _s ? 'ai_daily_limit' then (_s->>'ai_daily_limit')::int else ai_daily_limit end,
    payments_enabled = case when _s ? 'payments_enabled' then (_s->>'payments_enabled')::boolean else payments_enabled end,
    currency = case when _s ? 'currency' then upper(_s->>'currency') else currency end,
    support_email = case when _s ? 'support_email' then btrim(coalesce(_s->>'support_email', '')) else support_email end,
    plans = case when _s ? 'plans' then _s->'plans' else plans end,
    updated_by = (select auth.uid()), updated_at = now()
  where id;
  perform public.audit('settings.update', null, jsonb_build_object('keys', to_jsonb(changed)));
end $$;

drop function if exists public.admin_set_subscription(uuid, text, text, date, text);
create or replace function public.admin_set_subscription(_user uuid, _plan text, _status text, _renews_on date, _note text, _seats int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare pl jsonb;
begin
  perform public.assert_staff(true);
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'User not found.'; end if;
  if _plan is null or _plan = '' then
    delete from public.subscriptions where user_id = _user;
    perform public.audit('subscription.clear', _user, '{}'::jsonb);
    return;
  end if;
  select x into pl from public.platform_settings s, jsonb_array_elements(s.plans) x where s.id and x->>'id' = _plan;
  if pl is null then raise exception 'That plan does not exist. Add it in Platform settings first.'; end if;
  if coalesce(_status, '') not in ('active', 'trial', 'cancelled') then raise exception 'Choose active, trial or cancelled.'; end if;
  if _seats is not null and _seats > coalesce((pl->>'max_children')::int, 20) then raise exception 'This plan covers at most % children.', pl->>'max_children'; end if;
  insert into public.subscriptions (user_id, plan, status, renews_on, note, seats, updated_by, updated_at)
  values (_user, _plan, _status, _renews_on, left(coalesce(_note, ''), 300), _seats, (select auth.uid()), now())
  on conflict (user_id) do update set plan = excluded.plan, status = excluded.status, renews_on = excluded.renews_on,
    note = excluded.note, seats = excluded.seats, updated_by = excluded.updated_by, updated_at = now();
  perform public.audit('subscription.set', _user, jsonb_build_object('plan', _plan, 'status', _status, 'seats', _seats));
  perform private.notify(_user, 'account', 'Your plan: ' || (pl->>'name') || case when _status = 'active' then '' else ' (' || _status || ')' end,
    'An administrator updated your subscription.', '', null, null);
end $$;
revoke execute on function public.admin_set_subscription(uuid, text, text, date, text, int) from public, anon;
grant execute on function public.admin_set_subscription(uuid, text, text, date, text, int) to authenticated;

drop function if exists public.admin_subscriptions();
create or replace function public.admin_subscriptions()
returns table (user_id uuid, full_name text, email text, plan text, status text, renews_on date, note text, seats int, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  return query select s.user_id, p.full_name, p.email, s.plan, s.status, s.renews_on, s.note, s.seats, s.updated_at
    from public.subscriptions s join public.profiles p on p.id = s.user_id order by s.updated_at desc limit 500;
end $$;
revoke execute on function public.admin_subscriptions() from public, anon;
grant execute on function public.admin_subscriptions() to authenticated;

-- Parents and adult students ask for a plan. Card payments aren't connected, so the
-- request goes to the support team, who confirm payment and set the plan.
create or replace function public.request_plan(_plan text, _children int default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare pl jsonb; cur text; n int; price int;
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if private.is_restricted_student((select auth.uid())) then raise exception 'Ask your parent to choose a plan.' using errcode = '42501'; end if;
  select x, s.currency into pl, cur from public.platform_settings s, jsonb_array_elements(s.plans) x where s.id and x->>'id' = _plan;
  if pl is null then raise exception 'That plan is no longer offered.'; end if;
  n := greatest(1, coalesce(_children, 1));
  if n > coalesce((pl->>'max_children')::int, 20) then raise exception 'This plan covers at most % children.', pl->>'max_children'; end if;
  price := private.plan_price(pl, n);
  return public.open_ticket('Plan request: ' || (pl->>'name') || case when pl ? 'included_children' then ' for ' || n || ' child' || case when n = 1 then '' else 'ren' end else '' end,
    'billing',
    'I would like the ' || (pl->>'name') || ' plan' || case when pl ? 'included_children' then ' for ' || n || ' child' || case when n = 1 then '' else 'ren' end else '' end ||
    '. Price shown: ' || private.money(price, cur) || ' per ' || coalesce(pl->>'interval', 'month') || '. Please tell me how to pay.');
end $$;
revoke execute on function public.request_plan(text, int) from public, anon;
grant execute on function public.request_plan(text, int) to authenticated;

-- Default plans with family pricing (only if the plans were never edited).
update public.platform_settings set plans = '[
  {"id":"free","name":"Free","price_cents":0,"interval":"month","audience":"any","features":["Quick meeting rooms","Math step solver","Notifications"]},
  {"id":"student","name":"College Student","price_cents":900,"interval":"month","audience":"student","features":["Independent account","AI tutor","Lessons and Study Circles","Progress reports"]},
  {"id":"family","name":"Family","price_cents":1900,"interval":"month","audience":"family","included_children":2,"extra_child_cents":700,"max_children":6,"features":["Up to 6 children","Study Circles with parent approval","Watch Live","Progress reports and alerts"]},
  {"id":"professional","name":"Professional","price_cents":2500,"interval":"month","audience":"professional","features":["Unlimited lessons","Assignments and reports","Invoices"]}
]'::jsonb
where id and updated_by is null;
