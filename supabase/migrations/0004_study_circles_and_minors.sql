-- SmartShare Classroom, stage 1: minors, parent-controlled linking, Study Circles, parental settings.
--
-- * Students give a birth date. A student under 18 (or with no birth date yet) is a minor.
--   A minor can't use tutoring tools until a parent is linked, and only inside parent-approved
--   Study Circles and lessons. Minors can't request tutoring, join quick rooms or accept invitations.
-- * Parents link a child by asking with the child's email; the child confirms in the app.
--   (Replaces the student-created code from 0003.)
-- * Study Circles: a tutor's group with its own private meeting. Tutors propose students; a minor's
--   membership becomes active only after a linked parent approves. Parents can create circles too.
-- * Parents pick Single or Multiple circle mode per child, allowed subjects, and meeting permissions.

-- ---------------------------------------------------------------- birth date and minors
alter table public.profiles add column if not exists birth_date date
  check (birth_date > date '1900-01-01');

create or replace function private.is_minor(_u uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.birth_date > (current_date - interval '18 years')::date from public.profiles p where p.id = _u), true);
$$;

-- A minor student, i.e. one whose tutoring tools are parent-controlled.
create or replace function private.is_restricted_student(_u uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.user_has_role(_u, 'student')
     and not private.user_has_role(_u, 'tutor')
     and not private.user_has_role(_u, 'admin')
     and not private.user_has_role(_u, 'super_admin')
     and private.is_minor(_u);
$$;

create or replace function private.has_parent(_u uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.parent_links l join public.profiles p on p.id = l.parent_id
                 where l.student_id = _u and p.status = 'active');
$$;

-- Set your birth date once. After that, only an admin can change it.
create or replace function public.set_birth_date(_d date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if _d is null or _d > (current_date - interval '4 years')::date or _d < date '1900-01-02' then
    raise exception 'Please enter a real birth date.';
  end if;
  update public.profiles set birth_date = _d where id = (select auth.uid()) and birth_date is null;
  if not found then raise exception 'Your birth date is already set. Ask an admin to correct it.'; end if;
end $$;

create or replace function public.admin_set_birth_date(_target uuid, _d date)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  if _d is not null and (_d > (current_date - interval '4 years')::date or _d < date '1900-01-02') then
    raise exception 'Please enter a real birth date.';
  end if;
  update public.profiles set birth_date = _d where id = _target;
  perform public.audit('user.birth_date', _target, '{}'::jsonb);
end $$;

-- Sign-up keeps the birth date the student typed (if it's a real date).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted text := coalesce(meta ->> 'account_type', 'student');
  subj text[];
  bd date;
begin
  if wanted = 'professional' then wanted := 'tutor'; end if;
  if wanted not in ('student', 'parent', 'tutor') then wanted := 'student'; end if;
  begin
    bd := (meta ->> 'birth_date')::date;
    if bd > (current_date - interval '4 years')::date or bd < date '1900-01-02' then bd := null; end if;
  exception when others then bd := null;
  end;

  insert into public.profiles (id, email, full_name, birth_date)
  values (new.id, coalesce(new.email, ''), left(coalesce(meta ->> 'full_name', meta ->> 'name', ''), 80), bd);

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

-- ---------------------------------------------------------------- parent linking by request
drop function if exists public.create_parent_code();
drop function if exists public.link_child(text);
drop table if exists public.parent_link_codes;

create table public.parent_link_requests (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  requested_email text not null check (char_length(requested_email) <= 320),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create unique index parent_link_requests_one_pending on public.parent_link_requests (parent_id, student_id) where status = 'pending';
create index on public.parent_link_requests (student_id) where status = 'pending';
alter table public.parent_link_requests enable row level security;
create policy "link requests: either side reads" on public.parent_link_requests for select to authenticated
  using (parent_id = (select auth.uid()) or student_id = (select auth.uid()));
revoke insert, update, delete on public.parent_link_requests from authenticated, anon;

-- Parent: ask to link a child. Same answer whether or not the email exists.
create or replace function public.request_child_link(_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare kid uuid; em text := lower(btrim(coalesce(_email, '')));
begin
  if not public.has_role('parent') or not public.is_active_user() then
    raise exception 'Only parent accounts can link a child.' using errcode = '42501';
  end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Enter your child''s email address.'; end if;
  if (select count(*) from public.parent_link_requests where parent_id = (select auth.uid()) and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Too many requests today. Try again tomorrow.';
  end if;
  select p.id into kid from public.profiles p
   where lower(p.email) = em and p.status = 'active' and private.user_has_role(p.id, 'student') and p.id <> (select auth.uid());
  if kid is not null
     and not exists (select 1 from public.parent_links where parent_id = (select auth.uid()) and student_id = kid)
     and not exists (select 1 from public.parent_link_requests where parent_id = (select auth.uid()) and student_id = kid and status = 'pending') then
    insert into public.parent_link_requests (parent_id, student_id, requested_email) values ((select auth.uid()), kid, em);
    perform public.audit('family.request_link', kid, '{}'::jsonb);
  end if;
  return 'If a student account uses that email, they''ll see your request the next time they sign in.';
end $$;

-- Parent: outgoing requests (only the email they typed and the status).
create or replace function public.my_link_requests()
returns table (id uuid, direction text, other_name text, other_email text, status text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select r.id, 'outgoing', null::text, r.requested_email, r.status, r.created_at
    from public.parent_link_requests r where r.parent_id = (select auth.uid()) and r.status in ('pending', 'declined')
  union all
  select r.id, 'incoming', p.full_name, p.email, r.status, r.created_at
    from public.parent_link_requests r join public.profiles p on p.id = r.parent_id
   where r.student_id = (select auth.uid()) and r.status = 'pending'
  order by 6 desc;
$$;

-- Student: confirm or decline. Parent: cancel their own pending request.
create or replace function public.respond_link_request(_request uuid, _accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.parent_link_requests;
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
    insert into public.parent_links (parent_id, student_id) values (r.parent_id, r.student_id) on conflict do nothing;
    insert into public.child_settings (student_id, updated_by) values (r.student_id, r.parent_id) on conflict do nothing;
    perform public.audit('family.link', r.student_id, jsonb_build_object('parent', r.parent_id));
  end if;
end $$;

-- Removing a link. Minors can't remove a parent themselves (an admin can, for support).
create or replace function public.unlink_family(_other uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.parent_links where student_id = (select auth.uid()) and parent_id = _other)
     and private.is_minor((select auth.uid())) then
    raise exception 'Parent links can only be removed by your parent or by an admin.' using errcode = '42501';
  end if;
  delete from public.parent_links
   where (parent_id = (select auth.uid()) and student_id = _other)
      or (student_id = (select auth.uid()) and parent_id = _other);
  if found then perform public.audit('family.unlink', _other, '{}'::jsonb); end if;
end $$;

create or replace function public.admin_unlink_family(_parent uuid, _student uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  delete from public.parent_links where parent_id = _parent and student_id = _student;
  if found then perform public.audit('family.admin_unlink', _student, jsonb_build_object('parent', _parent)); end if;
end $$;

-- ---------------------------------------------------------------- parental settings
create table public.child_settings (
  student_id uuid primary key references public.profiles (id) on delete cascade,
  circle_mode text not null default 'single' check (circle_mode in ('single', 'multiple')),
  allowed_subjects text[] not null default '{}' check (cardinality(allowed_subjects) <= 20),
  allow_meetings boolean not null default true,
  allow_camera boolean not null default true,
  allow_microphone boolean not null default true,
  allow_screen_share boolean not null default false,
  allow_chat boolean not null default true,
  allow_files boolean not null default false,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.child_settings enable row level security;
create policy "child settings: student and parents read" on public.child_settings for select to authenticated
  using (student_id = (select auth.uid()) or private.is_parent_of(student_id));
revoke insert, update, delete on public.child_settings from authenticated, anon;

insert into public.child_settings (student_id) select distinct student_id from public.parent_links on conflict do nothing;

-- ---------------------------------------------------------------- Study Circles
alter table public.meetings drop constraint if exists meetings_kind_check;
alter table public.meetings add constraint meetings_kind_check check (kind in ('lesson', 'meeting', 'presentation', 'circle'));

create table public.study_circles (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  subject text not null check (char_length(subject) between 1 and 80),
  description text not null default '' check (char_length(description) <= 1000),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  created_by uuid not null references public.profiles (id) on delete cascade,
  meeting_id uuid references public.meetings (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.study_circles (tutor_id);
create index on public.study_circles (created_by);

create table public.circle_members (
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  status text not null check (status in ('pending_parent', 'pending_student', 'active', 'declined', 'removed')),
  invited_by uuid references public.profiles (id) on delete set null,
  decided_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  primary key (circle_id, student_id)
);
create index on public.circle_members (student_id);

create or replace function private.is_circle_owner(_circle uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.study_circles c where c.id = _circle
                 and (c.tutor_id = (select auth.uid()) or c.created_by = (select auth.uid())));
$$;
create or replace function private.can_see_circle(_circle uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_circle_owner(_circle) or exists (
    select 1 from public.circle_members m where m.circle_id = _circle and m.status not in ('declined', 'removed')
      and (m.student_id = (select auth.uid()) or private.is_parent_of(m.student_id)));
$$;

alter table public.study_circles enable row level security;
alter table public.circle_members enable row level security;
create policy "circles: owners, members and their parents read" on public.study_circles for select to authenticated
  using (private.can_see_circle(id));
create policy "circle members: owners, the student and parents read" on public.circle_members for select to authenticated
  using (student_id = (select auth.uid()) or private.is_parent_of(student_id) or private.is_circle_owner(circle_id));
revoke insert, update, delete on public.study_circles, public.circle_members from authenticated, anon;

-- Rules a parent sets: single/multiple mode and allowed subjects.
create or replace function private.check_circle_rules(_circle uuid, _student uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
declare s public.child_settings; subj text;
begin
  if not private.is_restricted_student(_student) then return; end if;
  if not private.has_parent(_student) then
    raise exception 'This student needs a linked parent before joining a Study Circle.';
  end if;
  select * into s from public.child_settings where student_id = _student;
  select subject into subj from public.study_circles where id = _circle;
  if coalesce(s.circle_mode, 'single') = 'single' and exists (
       select 1 from public.circle_members where student_id = _student and status = 'active' and circle_id <> _circle) then
    raise exception 'Single Study Circle mode: remove the current circle first, or switch to Multiple.';
  end if;
  if s.student_id is not null and cardinality(s.allowed_subjects) > 0
     and not exists (select 1 from unnest(s.allowed_subjects) a where lower(a) = lower(subj)) then
    raise exception 'The subject "%" isn''t on the allowed list for this child.', subj;
  end if;
end $$;

create or replace function private.activate_member(_circle uuid, _student uuid, _by uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  perform private.check_circle_rules(_circle, _student);
  insert into public.circle_members (circle_id, student_id, status, invited_by, decided_by, decided_at)
  values (_circle, _student, 'active', _by, _by, now())
  on conflict (circle_id, student_id) do update set status = 'active', decided_by = _by, decided_at = now();
  select meeting_id into mid from public.study_circles where id = _circle;
  if mid is not null then insert into public.meeting_participants (meeting_id, user_id) values (mid, _student) on conflict do nothing; end if;
end $$;

create or replace function private.deactivate_member(_circle uuid, _student uuid, _status text, _by uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  update public.circle_members set status = _status, decided_by = _by, decided_at = now()
   where circle_id = _circle and student_id = _student;
  select meeting_id into mid from public.study_circles where id = _circle;
  if mid is not null then delete from public.meeting_participants where meeting_id = mid and user_id = _student; end if;
end $$;

-- Create a circle. Tutors create their own; parents create one for a child with an approved tutor.
create or replace function public.create_circle(_name text, _subject text, _description text default '', _tutor uuid default null, _child uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare cid uuid; tid uuid; mid uuid; me uuid := (select auth.uid());
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if _child is not null then
    if not private.is_parent_of(_child) then raise exception 'You are not linked to this student.' using errcode = '42501'; end if;
    if _tutor is null or not private.user_has_role(_tutor, 'tutor') then raise exception 'Choose an approved professional (tutor).'; end if;
    tid := _tutor;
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

create or replace function public.update_circle(_circle uuid, _name text, _subject text, _description text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_circle_owner(_circle) then raise exception 'Only the circle''s professional or creator can edit it.' using errcode = '42501'; end if;
  update public.study_circles set name = left(btrim(_name), 80), subject = left(btrim(_subject), 80),
         description = left(coalesce(_description, ''), 1000), updated_at = now()
   where id = _circle and btrim(coalesce(_name, '')) <> '' and btrim(coalesce(_subject, '')) <> '';
  if not found then raise exception 'Give the circle a name and a subject.'; end if;
  update public.meetings set title = left(btrim(_name), 120) where id = (select meeting_id from public.study_circles where id = _circle);
end $$;

-- Delete a circle. A parent who created one may delete it only if every member is their own child.
create or replace function public.delete_circle(_circle uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.study_circles;
begin
  select * into c from public.study_circles where id = _circle;
  if not found then raise exception 'Circle not found.'; end if;
  if c.tutor_id <> (select auth.uid()) then
    if c.created_by <> (select auth.uid()) then raise exception 'Only the circle''s professional or creator can delete it.' using errcode = '42501'; end if;
    if exists (select 1 from public.circle_members m where m.circle_id = _circle and m.status <> 'removed'
               and not private.is_parent_of(m.student_id)) then
      raise exception 'Other families are in this circle. Remove your child instead.';
    end if;
  end if;
  delete from public.meetings where id = c.meeting_id;
  delete from public.study_circles where id = _circle;
  perform public.audit('circle.delete', null, jsonb_build_object('circle', _circle));
end $$;

-- Tutor: propose a student by email. Minors wait for a parent; adults accept themselves.
create or replace function public.invite_to_circle(_circle uuid, _email text)
returns text language plpgsql security definer set search_path = '' as $$
declare kid uuid; c public.study_circles;
begin
  select * into c from public.study_circles where id = _circle;
  if not found or c.tutor_id <> (select auth.uid()) or not public.has_role('tutor') then
    raise exception 'Only the circle''s professional can invite students.' using errcode = '42501';
  end if;
  if (select count(*) from public.circle_members where invited_by = (select auth.uid()) and created_at > now() - interval '1 day') >= 50 then
    raise exception 'Too many invitations today. Try again tomorrow.';
  end if;
  select p.id into kid from public.profiles p
   where lower(p.email) = lower(btrim(_email)) and p.status = 'active' and private.user_has_role(p.id, 'student');
  if kid is not null and not exists (select 1 from public.circle_members where circle_id = _circle and student_id = kid and status in ('active', 'pending_parent', 'pending_student')) then
    insert into public.circle_members (circle_id, student_id, status, invited_by)
    values (_circle, kid, case when private.is_restricted_student(kid) then 'pending_parent' else 'pending_student' end, (select auth.uid()))
    on conflict (circle_id, student_id) do update
      set status = excluded.status, invited_by = excluded.invited_by, created_at = now(), decided_by = null, decided_at = null;
  end if;
  return 'If a student account uses that email, the invitation was sent. Students under 18 join only after a parent approves.';
end $$;

-- Parent: add a linked child to a circle the parent created.
create or replace function public.add_child_to_circle(_circle uuid, _child uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_child) then raise exception 'You are not linked to this student.' using errcode = '42501'; end if;
  if not exists (select 1 from public.study_circles where id = _circle and created_by = (select auth.uid())) then
    raise exception 'You can add your child only to circles you created. For other circles, approve the professional''s invitation.' using errcode = '42501';
  end if;
  perform private.activate_member(_circle, _child, (select auth.uid()));
end $$;

-- Approve or decline an invitation: a linked parent (pending_parent) or an adult student (pending_student).
create or replace function public.respond_circle_invite(_circle uuid, _student uuid, _accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  select status into st from public.circle_members where circle_id = _circle and student_id = _student for update;
  if st is null then raise exception 'Invitation not found.'; end if;
  if st = 'pending_parent' and private.is_parent_of(_student) then null;
  elsif st = 'pending_student' and _student = (select auth.uid()) and not private.is_restricted_student(_student) then null;
  else raise exception 'You can''t answer this invitation.' using errcode = '42501';
  end if;
  if _accept then perform private.activate_member(_circle, _student, (select auth.uid()));
  else perform private.deactivate_member(_circle, _student, 'declined', (select auth.uid()));
  end if;
  perform public.audit(case when _accept then 'circle.approve' else 'circle.decline' end, _student, jsonb_build_object('circle', _circle));
end $$;

-- Remove a member: the circle's tutor or creator, a linked parent, or an adult student leaving.
create or replace function public.remove_circle_member(_circle uuid, _student uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not (private.is_circle_owner(_circle) or private.is_parent_of(_student)
          or (_student = (select auth.uid()) and not private.is_restricted_student(_student))) then
    raise exception 'You can''t remove this member.' using errcode = '42501';
  end if;
  perform private.deactivate_member(_circle, _student, 'removed', (select auth.uid()));
end $$;

-- Parent: settings for a child.
create or replace function public.set_child_settings(_child uuid, _s jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare mode text := coalesce(_s ->> 'circle_mode', 'single'); subj text[];
begin
  if not private.is_parent_of(_child) then raise exception 'You are not linked to this student.' using errcode = '42501'; end if;
  if mode not in ('single', 'multiple') then raise exception 'Unknown circle mode.'; end if;
  if mode = 'single' and (select count(*) from public.circle_members where student_id = _child and status = 'active') > 1 then
    raise exception 'Your child is in more than one circle. Remove the extra circles before choosing Single.';
  end if;
  select coalesce(array_agg(distinct left(btrim(x), 80)), '{}') into subj
    from jsonb_array_elements_text(case when jsonb_typeof(_s -> 'allowed_subjects') = 'array' then _s -> 'allowed_subjects' else '[]'::jsonb end) x
   where btrim(x) <> '';
  if cardinality(subj) > 20 then raise exception 'List at most 20 subjects.'; end if;
  insert into public.child_settings as cs (student_id, circle_mode, allowed_subjects, allow_meetings, allow_camera, allow_microphone,
                                            allow_screen_share, allow_chat, allow_files, updated_by, updated_at)
  values (_child, mode, subj, coalesce((_s ->> 'allow_meetings')::boolean, true), coalesce((_s ->> 'allow_camera')::boolean, true),
          coalesce((_s ->> 'allow_microphone')::boolean, true), coalesce((_s ->> 'allow_screen_share')::boolean, false),
          coalesce((_s ->> 'allow_chat')::boolean, true), coalesce((_s ->> 'allow_files')::boolean, false), (select auth.uid()), now())
  on conflict (student_id) do update set circle_mode = excluded.circle_mode, allowed_subjects = excluded.allowed_subjects,
    allow_meetings = excluded.allow_meetings, allow_camera = excluded.allow_camera, allow_microphone = excluded.allow_microphone,
    allow_screen_share = excluded.allow_screen_share, allow_chat = excluded.allow_chat, allow_files = excluded.allow_files,
    updated_by = excluded.updated_by, updated_at = now();
  perform public.audit('family.settings', _child, '{}'::jsonb);
end $$;

-- Everything the caller may see about circles, shaped for their role.
create or replace function public.my_circles()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'subject', c.subject, 'description', c.description,
      'tutor_id', c.tutor_id, 'tutor', t.full_name, 'created_by', c.created_by,
      'mine', c.tutor_id = (select auth.uid()) or c.created_by = (select auth.uid()),
      'code', case when private.is_circle_owner(c.id)
                     or exists (select 1 from public.circle_members m where m.circle_id = c.id and m.student_id = (select auth.uid()) and m.status = 'active')
                   then mt.code end,
      'members', (select coalesce(jsonb_agg(jsonb_build_object('student_id', m.student_id, 'name', p.full_name, 'status', m.status,
                          'minor', private.is_restricted_student(m.student_id)) order by p.full_name), '[]'::jsonb)
                    from public.circle_members m join public.profiles p on p.id = m.student_id
                   where m.circle_id = c.id and m.status not in ('declined', 'removed')
                     and (private.is_circle_owner(c.id) or m.student_id = (select auth.uid()) or private.is_parent_of(m.student_id)))
    ) order by c.created_at desc), '[]'::jsonb)
  from public.study_circles c
  join public.profiles t on t.id = c.tutor_id
  left join public.meetings mt on mt.id = c.meeting_id
  where private.can_see_circle(c.id);
$$;

-- ---------------------------------------------------------------- minors in existing features
-- Minors can't send tutoring requests themselves; a parent books for them.
drop policy if exists "requests: students create" on public.tutoring_requests;
create policy "requests: students create" on public.tutoring_requests for insert to authenticated
  with check (
    student_id = (select auth.uid()) and status = 'open' and public.has_role('student')
    and not private.is_restricted_student((select auth.uid()))
    and (tutor_id is null or private.user_has_role(tutor_id, 'tutor'))
  );

-- Hosts can't pull a minor into a meeting; minors join through circles or lessons.
create or replace function public.invite_to_meeting(_meeting uuid, _email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.is_meeting_host(_meeting) then raise exception 'Only the host can invite people.' using errcode = '42501'; end if;
  select id into uid from public.profiles where lower(email) = lower(trim(_email)) and status = 'active';
  if uid is null then return false; end if;
  if private.is_restricted_student(uid) then
    raise exception 'Students under 18 join through a Study Circle, so their parent can approve it.' using errcode = '42501';
  end if;
  insert into public.meeting_participants (meeting_id, user_id) values (_meeting, uid) on conflict do nothing;
  return true;
end $$;

-- Meeting entry check, now with parental permissions for minors.
create or replace function public.join_meeting(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  m public.meetings; uid uuid := (select auth.uid()); minor boolean := false; s public.child_settings; perms jsonb;
begin
  if p_code !~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$' then return jsonb_build_object('status', 'denied'); end if;
  if uid is not null then minor := private.is_restricted_student(uid); end if;
  select * into m from public.meetings where code = p_code;
  if not found then
    if minor then return jsonb_build_object('status', 'denied', 'reason', 'minor'); end if;
    return jsonb_build_object('status', 'open');
  end if;
  if uid is null then return jsonb_build_object('status', 'signin'); end if;
  if not public.is_active_user() then return jsonb_build_object('status', 'denied'); end if;

  if minor then
    select * into s from public.child_settings where student_id = uid;
    if not private.has_parent(uid) or not coalesce(s.allow_meetings, true) then
      return jsonb_build_object('status', 'denied', 'reason', 'parent');
    end if;
    if not exists (select 1 from public.meeting_participants where meeting_id = m.id and user_id = uid)
       or not (m.kind = 'lesson' or exists (select 1 from public.study_circles c join public.circle_members cm on cm.circle_id = c.id
                                           where c.meeting_id = m.id and cm.student_id = uid and cm.status = 'active')) then
      return jsonb_build_object('status', 'denied', 'reason', 'parent');
    end if;
    perms := jsonb_build_object('camera', coalesce(s.allow_camera, true), 'microphone', coalesce(s.allow_microphone, true),
                                'screen', coalesce(s.allow_screen_share, false), 'chat', coalesce(s.allow_chat, true), 'files', coalesce(s.allow_files, false));
    return jsonb_build_object('status', 'allowed', 'title', m.title, 'host', false, 'perms', perms);
  end if;

  if m.host_id = uid or exists (select 1 from public.meeting_participants where meeting_id = m.id and user_id = uid) then
    return jsonb_build_object('status', 'allowed', 'title', m.title, 'host', m.host_id = uid);
  end if;
  if m.access = 'signed_in' then
    insert into public.meeting_participants (meeting_id, user_id) values (m.id, uid) on conflict do nothing;
    return jsonb_build_object('status', 'allowed', 'title', m.title, 'host', false);
  end if;
  return jsonb_build_object('status', 'denied');
end $$;

-- Names: also circle tutors, members and the parents involved.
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
    or exists (select 1 from public.study_circles c join public.circle_members m on m.circle_id = c.id
               where m.student_id = p.id and m.status not in ('declined', 'removed') and private.is_circle_owner(c.id))
    or exists (select 1 from public.tutoring_requests r where r.student_id = p.id and (r.tutor_id = (select auth.uid()) or (r.status = 'open' and r.tutor_id is null and public.has_role('tutor'))))
    or exists (select 1 from public.tutoring_requests r where r.tutor_id = p.id and r.student_id = (select auth.uid()))
    or exists (select 1 from public.meeting_participants a join public.meeting_participants b on a.meeting_id = b.meeting_id
               where a.user_id = p.id and b.user_id = (select auth.uid()))
    or exists (select 1 from public.meetings m join public.meeting_participants b on b.meeting_id = m.id
               where (m.host_id = p.id and b.user_id = (select auth.uid())) or (m.host_id = (select auth.uid()) and b.user_id = p.id))
  );
$$;

-- Parent overview gains circles, settings and the minor flag.
create or replace function public.child_overview(_child uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_child) then
    raise exception 'You are not linked to this student.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'child', (select jsonb_build_object('id', p.id, 'full_name', p.full_name, 'school', p.school,
                                        'minor', private.is_restricted_student(p.id), 'birth_date_set', p.birth_date is not null)
              from public.profiles p where p.id = _child),
    'settings', (select to_jsonb(s) - 'student_id' - 'updated_by' from public.child_settings s where s.student_id = _child),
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

-- ---------------------------------------------------------------- privileges
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_super_admin(text) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.handle_user_email_change() from authenticated;
revoke execute on function public.audit(text, uuid, jsonb) from authenticated;
grant execute on function public.join_meeting(text) to anon;
grant execute on function public.list_tutors() to anon;

revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
