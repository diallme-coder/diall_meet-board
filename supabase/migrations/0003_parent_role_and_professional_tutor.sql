-- SmartShare Classroom: roles are now Student, Parent, Professional (Tutor), Admin, Super Admin.
--  * "Professional" and "Tutor" are one role, stored as 'tutor' and shown as "Professional (Tutor)".
--    It still needs an approved application. The old 'professional' value stays in the enum
--    (Postgres can't drop enum values) but is never granted again.
--  * "Parent" is new. A parent sees nothing until a student links them with a one-time code
--    that the student creates. Parents see their child's schedule, requests and homework status,
--    never homework files, meetings or recordings.
--
-- Run part 1 on its own first: a new enum value can't be used in the same transaction.

-- ---------------------------------------------------------------- part 1
alter type public.app_role add value if not exists 'parent';

-- ---------------------------------------------------------------- part 2
-- 1. Merge Professional into Professional (Tutor). Nobody skips tutor approval:
--    a professional who isn't an approved tutor gets a pending application and a student role.
insert into public.tutor_applications (user_id, qualifications)
select distinct ur.user_id, 'Moved from the old Professional role. Please review.'
from public.user_roles ur
where ur.role = 'professional'
  and not exists (select 1 from public.user_roles t where t.user_id = ur.user_id and t.role = 'tutor')
  and not exists (select 1 from public.tutor_applications a where a.user_id = ur.user_id and a.status = 'pending');

insert into public.user_roles (user_id, role)
select ur.user_id, 'student' from public.user_roles ur
where ur.role = 'professional'
  and not exists (select 1 from public.user_roles t where t.user_id = ur.user_id and t.role in ('tutor', 'student'))
on conflict do nothing;

delete from public.user_roles where role = 'professional';

-- 2. Sign-up: student, parent, or an application for Professional (Tutor).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted text := coalesce(meta ->> 'account_type', 'student');
  subj text[];
begin
  if wanted = 'professional' then wanted := 'tutor'; end if;
  if wanted not in ('student', 'parent', 'tutor') then wanted := 'student'; end if;

  insert into public.profiles (id, email, full_name)
  values (new.id, coalesce(new.email, ''), left(coalesce(meta ->> 'full_name', meta ->> 'name', ''), 80));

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

-- 3. Self-service roles: student and parent only.
create or replace function public.add_self_role(_role public.app_role)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if _role not in ('student', 'parent') then
    raise exception 'That role needs approval from an administrator.' using errcode = '42501';
  end if;
  insert into public.user_roles (user_id, role) values ((select auth.uid()), _role) on conflict do nothing;
end $$;

-- 4. Admins can't grant the retired Professional role.
create or replace function public.set_user_role(_target uuid, _role public.app_role, _enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  target_is_staff boolean;
begin
  perform public.assert_staff(_role in ('admin', 'super_admin'));
  if _enabled and _role = 'professional' then
    raise exception 'Professional is now part of Professional (Tutor). Approve a tutor application instead.';
  end if;
  if _target = me then
    raise exception 'You can''t change your own roles. Ask another administrator.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = _target) then
    raise exception 'User not found.';
  end if;
  target_is_staff := exists (select 1 from public.user_roles where user_id = _target and role in ('admin', 'super_admin'));
  if target_is_staff and not public.has_role('super_admin') then
    raise exception 'Only a super admin can change an administrator''s roles.' using errcode = '42501';
  end if;
  if _enabled and _role = 'tutor' and not exists (
       select 1 from public.tutor_applications where user_id = _target and status = 'approved') then
    raise exception 'Professionals (tutors) must be approved first. Review their application.' using errcode = '42501';
  end if;
  if not _enabled and _role = 'super_admin' and (
       select count(*) from public.user_roles ur join public.profiles p on p.id = ur.user_id
       where ur.role = 'super_admin' and p.status = 'active' and ur.user_id <> _target) = 0 then
    raise exception 'There must always be at least one active super admin.';
  end if;

  if _enabled then
    insert into public.user_roles (user_id, role, granted_by) values (_target, _role, me) on conflict do nothing;
  else
    delete from public.user_roles where user_id = _target and role = _role;
  end if;
  perform public.audit(case when _enabled then 'role.grant' else 'role.revoke' end, _target, jsonb_build_object('role', _role));
end $$;

-- 5. Parent links. Created only by link_child() with a code from the student.
create table public.parent_links (
  parent_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (parent_id, student_id),
  check (parent_id <> student_id)
);
create index on public.parent_links (student_id);
alter table public.parent_links enable row level security;
create policy "family: either side reads" on public.parent_links for select to authenticated
  using (parent_id = (select auth.uid()) or student_id = (select auth.uid()));
create policy "family: either side removes" on public.parent_links for delete to authenticated
  using (parent_id = (select auth.uid()) or student_id = (select auth.uid()));
revoke insert, update on public.parent_links from authenticated, anon;

-- One active code per student, stored hashed, single use, 24 hours.
create table public.parent_link_codes (
  student_id uuid primary key references public.profiles (id) on delete cascade,
  code_hash text not null unique,
  expires_at timestamptz not null
);
alter table public.parent_link_codes enable row level security; -- no policies: functions only
revoke all on public.parent_link_codes from authenticated, anon;

alter table public.tutoring_requests
  add column requested_by uuid references public.profiles (id) on delete set null;

create or replace function private.code_hash(_code text)
returns text language sql immutable set search_path = '' as $$
  select encode(extensions.digest(upper(regexp_replace(coalesce(_code, ''), '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
$$;
revoke execute on function private.code_hash(text) from public, anon;
grant execute on function private.code_hash(text) to authenticated;

create or replace function private.is_parent_of(_student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role('parent') and exists (
    select 1 from public.parent_links l join public.profiles s on s.id = l.student_id
    where l.parent_id = (select auth.uid()) and l.student_id = _student and s.status = 'active');
$$;
revoke execute on function private.is_parent_of(uuid) from public, anon;
grant execute on function private.is_parent_of(uuid) to authenticated;

-- Student: make a code to give to a parent. Replaces any earlier code.
create or replace function public.create_parent_code()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- 32 letters: no 0/O or 1/I
  b bytea := extensions.gen_random_bytes(8);
  raw text := '';
  i int;
  exp timestamptz := now() + interval '24 hours';
begin
  if not public.has_role('student') then
    raise exception 'Only students can link a parent.' using errcode = '42501';
  end if;
  for i in 0..7 loop raw := raw || substr(alphabet, (get_byte(b, i) % 32) + 1, 1); end loop;
  insert into public.parent_link_codes (student_id, code_hash, expires_at)
  values ((select auth.uid()), private.code_hash(raw), exp)
  on conflict (student_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at;
  perform public.audit('family.code', (select auth.uid()), '{}'::jsonb);
  return jsonb_build_object('code', substr(raw, 1, 4) || '-' || substr(raw, 5, 4), 'expires_at', exp);
end $$;

-- Parent: use the student's code.
create or replace function public.link_child(_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.parent_link_codes;
  child_name text;
begin
  if not public.has_role('parent') then
    raise exception 'Only parent accounts can link a student.' using errcode = '42501';
  end if;
  delete from public.parent_link_codes
   where code_hash = private.code_hash(_code) and expires_at > now()
   returning * into c;
  if c.student_id is null then
    raise exception 'That code is wrong or has expired. Ask your child for a new one.';
  end if;
  if c.student_id = (select auth.uid()) then
    raise exception 'You can''t link your own account.';
  end if;
  insert into public.parent_links (parent_id, student_id) values ((select auth.uid()), c.student_id) on conflict do nothing;
  select full_name into child_name from public.profiles where id = c.student_id;
  perform public.audit('family.link', c.student_id, '{}'::jsonb);
  return jsonb_build_object('id', c.student_id, 'full_name', child_name);
end $$;

-- Either side: who is in my family.
create or replace function public.my_family()
returns table (id uuid, full_name text, relation text, linked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, 'child', l.created_at
    from public.parent_links l join public.profiles p on p.id = l.student_id
   where l.parent_id = (select auth.uid())
  union all
  select p.id, p.full_name, 'parent', l.created_at
    from public.parent_links l join public.profiles p on p.id = l.parent_id
   where l.student_id = (select auth.uid())
  order by 3, 2;
$$;

create or replace function public.unlink_family(_other uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.parent_links
   where (parent_id = (select auth.uid()) and student_id = _other)
      or (student_id = (select auth.uid()) and parent_id = _other);
  if found then perform public.audit('family.unlink', _other, '{}'::jsonb); end if;
end $$;

-- Parent: what a linked child is doing. No files, meeting content or recordings.
create or replace function public.child_overview(_child uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_child) then
    raise exception 'You are not linked to this student.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'child', (select jsonb_build_object('id', p.id, 'full_name', p.full_name, 'school', p.school) from public.profiles p where p.id = _child),
    'lessons', coalesce((select jsonb_agg(jsonb_build_object(
        'title', l.title, 'starts_at', l.starts_at, 'status', l.status, 'tutor', t.full_name) order by l.starts_at desc nulls last)
      from (select * from public.lessons where student_id = _child order by starts_at desc nulls last limit 50) l
      left join public.profiles t on t.id = l.tutor_id), '[]'::jsonb),
    'requests', coalesce((select jsonb_agg(jsonb_build_object(
        'subject', r.subject, 'status', r.status, 'preferred_time', r.preferred_time, 'created_at', r.created_at,
        'tutor', t.full_name, 'by_parent', r.requested_by is not null and r.requested_by <> r.student_id) order by r.created_at desc)
      from (select * from public.tutoring_requests where student_id = _child order by created_at desc limit 50) r
      left join public.profiles t on t.id = r.tutor_id), '[]'::jsonb),
    'homework', coalesce((select jsonb_agg(jsonb_build_object(
        'title', h.title, 'created_at', h.created_at, 'reviewed', h.feedback <> '', 'feedback', h.feedback, 'tutor', t.full_name)
        order by h.created_at desc)
      from (select * from public.homework where student_id = _child order by created_at desc limit 50) h
      left join public.profiles t on t.id = h.tutor_id), '[]'::jsonb)
  );
end $$;

-- Parent: ask for tutoring on a linked child's behalf.
create or replace function public.request_tutoring_for_child(
  _child uuid, _subject text, _details text default '', _preferred_time text default '', _tutor uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if not private.is_parent_of(_child) then
    raise exception 'You are not linked to this student.' using errcode = '42501';
  end if;
  if not private.user_has_role(_child, 'student') then
    raise exception 'This account is not a student account.';
  end if;
  if _tutor is not null and not private.user_has_role(_tutor, 'tutor') then
    raise exception 'Pick an approved professional (tutor).';
  end if;
  if (select count(*) from public.tutoring_requests
       where requested_by = (select auth.uid()) and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Too many requests today. Try again tomorrow.';
  end if;
  insert into public.tutoring_requests (student_id, tutor_id, subject, details, preferred_time, requested_by)
  values (_child, _tutor, left(btrim(_subject), 80), left(coalesce(_details, ''), 2000), left(coalesce(_preferred_time, ''), 120), (select auth.uid()))
  returning id into new_id;
  perform public.audit('family.request', _child, jsonb_build_object('request', new_id));
  return new_id;
end $$;

-- Parents see the names of their children's tutors; students see their parents.
create or replace function public.get_display_names(_ids uuid[])
returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.profiles p
  where p.id = any(_ids) and (
       p.id = (select auth.uid())
    or public.is_staff()
    or private.user_has_role(p.id, 'tutor')
    or exists (select 1 from public.parent_links l where (l.parent_id = (select auth.uid()) and l.student_id = p.id)
                                                     or (l.student_id = (select auth.uid()) and l.parent_id = p.id))
    or exists (select 1 from public.tutoring_requests r where r.student_id = p.id and (r.tutor_id = (select auth.uid()) or (r.status = 'open' and r.tutor_id is null and public.has_role('tutor'))))
    or exists (select 1 from public.tutoring_requests r where r.tutor_id = p.id and r.student_id = (select auth.uid()))
    or exists (select 1 from public.meeting_participants a join public.meeting_participants b on a.meeting_id = b.meeting_id
               where a.user_id = p.id and b.user_id = (select auth.uid()))
    or exists (select 1 from public.meetings m join public.meeting_participants b on b.meeting_id = m.id
               where (m.host_id = p.id and b.user_id = (select auth.uid())) or (m.host_id = (select auth.uid()) and b.user_id = p.id))
  );
$$;

revoke execute on function public.create_parent_code() from public, anon;
revoke execute on function public.link_child(text) from public, anon;
revoke execute on function public.my_family() from public, anon;
revoke execute on function public.unlink_family(uuid) from public, anon;
revoke execute on function public.child_overview(uuid) from public, anon;
revoke execute on function public.request_tutoring_for_child(uuid, text, text, text, uuid) from public, anon;
revoke execute on function public.get_display_names(uuid[]) from public, anon;
grant execute on function public.create_parent_code() to authenticated;
grant execute on function public.link_child(text) to authenticated;
grant execute on function public.my_family() to authenticated;
grant execute on function public.unlink_family(uuid) to authenticated;
grant execute on function public.child_overview(uuid) to authenticated;
grant execute on function public.request_tutoring_for_child(uuid, text, text, text, uuid) to authenticated;
grant execute on function public.get_display_names(uuid[]) to authenticated;
