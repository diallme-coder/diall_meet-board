-- Family billing, part 2: enforce plan entitlements in existing functions.
-- Apply at go-live only, with Super Admin approval: this changes live behaviour for parents
-- (Study Circle creation and limits, children covered, Watch Live) and for students under 18 (AI tutor).
-- Needs 0021_family_billing.sql. Nothing is deleted: existing circles, members and records stay.

-- Study Circles: parents need a plan that includes circles, stay within its circle limit, and the child must
-- be covered by the plan. Existing circles are never touched.
create or replace function public.create_circle(_name text, _subject text, _description text default '', _tutor uuid default null, _child uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid; tid uuid; mid uuid; me uuid := (select auth.uid()); e jsonb; n int;
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if _child is not null then
    if not private.is_parent_of(_child) then raise exception 'You are not linked to this student.' using errcode = '42501'; end if;
    if _tutor is null or not private.user_has_role(_tutor, 'tutor') then raise exception 'Choose an approved professional (tutor).'; end if;
    tid := _tutor;
    perform pg_advisory_xact_lock(hashtext('circles:' || me::text));
    e := private.family_entitlement(me);
    if not coalesce((e -> 'entitlements' ->> 'create_circles')::boolean, false) then
      raise exception 'Your plan doesn''t include creating Study Circles. Choose Family Basic or Family Premium in Payments.' using hint = 'plan';
    end if;
    select count(*) into n from public.study_circles where created_by = me and tutor_id <> me;
    if n >= (e ->> 'max_circles')::int then
      raise exception 'Your plan includes % Study Circles and you have %. Upgrade your plan to create more.', e ->> 'max_circles', n using hint = 'plan';
    end if;
    if not private.child_covered(me, _child) then
      raise exception 'Your plan covers % linked children. Upgrade to Family Premium to include this child.', e ->> 'max_children' using hint = 'plan';
    end if;
  elsif public.has_role('tutor') then
    tid := me;
  else
    raise exception 'Only approved professionals (tutors) and parents can create Study Circles.' using errcode = '42501';
  end if;
  if btrim(coalesce(_name, '')) = '' or btrim(coalesce(_subject, '')) = '' then raise exception 'Give the circle a name and a subject.'; end if;

  insert into public.meetings (code, host_id, title, kind, access)
  values (public.new_meeting_code(), tid, left(btrim(_name), 120), 'circle', 'invited') returning id into mid;
  insert into public.study_circles (name, subject, description, tutor_id, created_by, meeting_id)
  values (left(btrim(_name), 80), left(btrim(_subject), 80), left(coalesce(_description, ''), 1000), tid, me, mid)
  returning id into cid;
  if _child is not null then perform private.activate_member(cid, _child, me); end if;
  perform public.audit('circle.create', _child, jsonb_build_object('circle', cid));
  return cid;
end $$;

-- Watch Live: part of the paid plans, for children the plan covers.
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
  if not private.family_can(uid, 'live_monitoring') then return jsonb_build_object('status', 'denied', 'reason', 'plan'); end if;
  select coalesce(array_agg(x), '{}') into kids from unnest(kids) x where private.child_covered(uid, x);
  if cardinality(kids) = 0 then return jsonb_build_object('status', 'denied', 'reason', 'plan'); end if;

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

-- AI tutor: students under 18 need a linked parent whose plan includes it and covers them.
create or replace function public.ai_tutor_begin()
returns jsonb language plpgsql security definer set search_path = '' as $$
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
  if minor and not exists (select 1 from public.parent_links l where l.student_id = uid
                            and private.family_can(l.parent_id, 'ai_tutor') and private.child_covered(l.parent_id, uid)) then
    return jsonb_build_object('ok', false, 'reason', 'plan');
  end if;
  insert into public.ai_usage (user_id, day, count) values (uid, current_date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1
  where public.ai_usage.count < s.ai_daily_limit
  returning count into n;
  if n is null or n > s.ai_daily_limit then return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', s.ai_daily_limit); end if;
  return jsonb_build_object('ok', true, 'remaining', s.ai_daily_limit - n, 'young', minor,
    'level', (select grade_level from public.profiles where id = uid), 'child', private.is_child(uid));
end $$;

