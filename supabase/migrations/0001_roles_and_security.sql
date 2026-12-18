-- SmartShare Classroom: role-based access with Row Level Security.
-- Applied to Supabase project "smartshare-classroom". Run files in order.
--
-- Principles
--   * Every table has RLS on. Clients never write roles, statuses or reviews directly:
--     those go through SECURITY DEFINER functions that check the caller.
--   * Nobody can change their own roles. Only super admins grant admin/super admin.
--   * Admin and super admin actions require two-factor authentication (JWT aal2).
--   * Admins do NOT get access to private meeting content, homework files or recordings.

create extension if not exists pgcrypto;

-- ===================================================================
-- Types and core tables
-- ===================================================================
create type public.app_role as enum ('super_admin', 'admin', 'tutor', 'student', 'professional');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null default '',
  full_name text not null default '' check (char_length(full_name) <= 80),
  bio text not null default '' check (char_length(bio) <= 1000),
  school text not null default '' check (char_length(school) <= 120),
  subjects text[] not null default '{}' check (cardinality(subjects) <= 15),
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.app_role not null,
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table public.tutor_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subjects text[] not null default '{}' check (cardinality(subjects) <= 15),
  qualifications text not null default '' check (char_length(qualifications) <= 2000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  review_note text not null default '' check (char_length(review_note) <= 500),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index tutor_applications_one_pending on public.tutor_applications (user_id) where status = 'pending';

create table public.audit_log (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- ===================================================================
-- Helper functions (SECURITY DEFINER, fixed search_path)
-- ===================================================================
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.status = 'active');
$$;

create or replace function public.has_role(_role public.app_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles ur
    join public.profiles p on p.id = ur.user_id
    where ur.user_id = (select auth.uid()) and ur.role = _role and p.status = 'active'
  );
$$;

create or replace function public.user_has_role(_user uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles ur join public.profiles p on p.id = ur.user_id
    where ur.user_id = _user and ur.role = _role and p.status = 'active'
  );
$$;

create or replace function public.is_mfa()
returns boolean language sql stable set search_path = '' as $$
  select coalesce((select auth.jwt()) ->> 'aal', 'aal1') = 'aal2';
$$;

-- Staff with a verified second factor in this session.
create or replace function public.is_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select (public.has_role('admin') or public.has_role('super_admin')) and public.is_mfa();
$$;

create or replace function public.assert_staff(_super_only boolean default false)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Please sign in.' using errcode = '42501';
  end if;
  if _super_only then
    if not public.has_role('super_admin') then
      raise exception 'Only a super admin can do this.' using errcode = '42501';
    end if;
  elsif not (public.has_role('admin') or public.has_role('super_admin')) then
    raise exception 'Only administrators can do this.' using errcode = '42501';
  end if;
  if not public.is_mfa() then
    raise exception 'Verify with two-factor authentication to use administrator tools.' using errcode = '42501';
  end if;
end $$;

create or replace function public.audit(_action text, _target uuid, _details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, target_id, details) values ((select auth.uid()), _action, _target, coalesce(_details, '{}'::jsonb));
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();

-- Clean a list of subjects coming from user input.
create or replace function public.clean_subjects(_in text[])
returns text[] language sql immutable set search_path = '' as $$
  select coalesce(array_agg(distinct left(trim(s), 40)) filter (where trim(s) <> ''), '{}')
  from unnest(coalesce(_in, '{}')) as s
  limit 1;
$$;

-- ===================================================================
-- New users: profile + the low-privilege role they asked for.
-- Admin roles are never granted here. "tutor" only creates a pending application.
-- ===================================================================
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  wanted text := coalesce(meta ->> 'account_type', 'student');
  subj text[];
begin
  if wanted not in ('student', 'tutor', 'professional') then wanted := 'student'; end if;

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

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep profile email in sync when a user confirms a new email.
create or replace function public.handle_user_email_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.email is distinct from old.email then
    update public.profiles set email = coalesce(new.email, '') where id = new.id;
  end if;
  return new;
end $$;
create trigger on_auth_user_email after update of email on auth.users
  for each row execute function public.handle_user_email_change();

-- ===================================================================
-- Meetings, tutoring, lessons, homework, recordings
-- ===================================================================
create table public.meetings (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$'),
  host_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  kind text not null default 'meeting' check (kind in ('lesson', 'meeting', 'presentation')),
  access text not null default 'invited' check (access in ('invited', 'signed_in')),
  scheduled_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.meeting_participants (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (meeting_id, user_id)
);

create table public.tutoring_requests (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  tutor_id uuid references public.profiles (id) on delete set null,
  subject text not null check (char_length(subject) between 1 and 80),
  details text not null default '' check (char_length(details) <= 2000),
  preferred_time text not null default '' check (char_length(preferred_time) <= 120),
  status text not null default 'open' check (status in ('open', 'accepted', 'declined', 'cancelled', 'completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger requests_touch before update on public.tutoring_requests for each row execute function public.touch_updated_at();

create table public.lessons (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid references public.tutoring_requests (id) on delete set null,
  meeting_id uuid references public.meetings (id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  starts_at timestamptz,
  notes text not null default '' check (char_length(notes) <= 4000),
  status text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled')),
  created_at timestamptz not null default now()
);

create table public.homework (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  tutor_id uuid references public.profiles (id) on delete set null,
  lesson_id uuid references public.lessons (id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  note text not null default '' check (char_length(note) <= 2000),
  file_path text not null check (char_length(file_path) <= 300),
  file_name text not null default '' check (char_length(file_name) <= 200),
  feedback text not null default '' check (char_length(feedback) <= 4000),
  created_at timestamptz not null default now()
);

create table public.recordings (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  uploaded_by uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  file_path text not null check (char_length(file_path) <= 300),
  created_at timestamptz not null default now()
);

create index on public.user_roles (role);
create index on public.meetings (host_id);
create index on public.meeting_participants (user_id);
create index on public.tutoring_requests (student_id);
create index on public.tutoring_requests (tutor_id);
create index on public.tutoring_requests (status);
create index on public.lessons (tutor_id);
create index on public.lessons (student_id);
create index on public.homework (student_id);
create index on public.homework (tutor_id);
create index on public.recordings (meeting_id);
create index on public.tutor_applications (status);

-- Membership helpers (definer, to avoid RLS recursion)
create or replace function public.is_meeting_host(_meeting uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.meetings m where m.id = _meeting and m.host_id = (select auth.uid()));
$$;
create or replace function public.is_meeting_member(_meeting uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_meeting_host(_meeting)
      or exists (select 1 from public.meeting_participants mp where mp.meeting_id = _meeting and mp.user_id = (select auth.uid()));
$$;
-- Tutor and student are linked by an accepted request or a lesson.
create or replace function public.works_with(_tutor uuid, _student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.tutoring_requests r where r.tutor_id = _tutor and r.student_id = _student and r.status in ('accepted', 'completed'))
      or exists (select 1 from public.lessons l where l.tutor_id = _tutor and l.student_id = _student);
$$;

-- ===================================================================
-- Row Level Security
-- ===================================================================
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.tutor_applications enable row level security;
alter table public.audit_log enable row level security;
alter table public.meetings enable row level security;
alter table public.meeting_participants enable row level security;
alter table public.tutoring_requests enable row level security;
alter table public.lessons enable row level security;
alter table public.homework enable row level security;
alter table public.recordings enable row level security;

-- No anonymous access to any table.
revoke all on all tables in schema public from anon;

-- profiles: you see yourself; staff (with 2FA) see everyone. Other people's names come from get_display_names().
create policy "profiles: read own" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "profiles: staff read" on public.profiles for select to authenticated using (public.is_staff());
create policy "profiles: update own" on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke insert, update, delete on public.profiles from authenticated;
grant update (full_name, bio, school, subjects) on public.profiles to authenticated; -- never status or email

-- user_roles: read own; staff read all. Writes only through set_user_role().
create policy "roles: read own" on public.user_roles for select to authenticated using (user_id = (select auth.uid()));
create policy "roles: staff read" on public.user_roles for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.user_roles from authenticated;

-- tutor applications: read own; staff read all. Writes through apply_as_tutor() / review_tutor_application().
create policy "applications: read own" on public.tutor_applications for select to authenticated using (user_id = (select auth.uid()));
create policy "applications: staff read" on public.tutor_applications for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.tutor_applications from authenticated;

-- audit log: staff read only.
create policy "audit: staff read" on public.audit_log for select to authenticated using (public.is_staff());
revoke insert, update, delete on public.audit_log from authenticated;

-- meetings: host and participants only. Admins are NOT included.
create policy "meetings: members read" on public.meetings for select to authenticated
  using (host_id = (select auth.uid()) or public.is_meeting_member(id));
create policy "meetings: hosts create" on public.meetings for insert to authenticated
  with check (
    host_id = (select auth.uid()) and public.is_active_user()
    and (public.has_role('tutor') or public.has_role('professional') or public.has_role('admin') or public.has_role('super_admin'))
    and (kind <> 'lesson' or public.has_role('tutor'))
  );
create policy "meetings: host updates" on public.meetings for update to authenticated
  using (host_id = (select auth.uid())) with check (host_id = (select auth.uid()));
create policy "meetings: host deletes" on public.meetings for delete to authenticated using (host_id = (select auth.uid()));
revoke update on public.meetings from authenticated;
grant update (title, kind, access, scheduled_at) on public.meetings to authenticated;

create policy "participants: members read" on public.meeting_participants for select to authenticated
  using (user_id = (select auth.uid()) or public.is_meeting_member(meeting_id));
create policy "participants: host removes or self leaves" on public.meeting_participants for delete to authenticated
  using (user_id = (select auth.uid()) or public.is_meeting_host(meeting_id));
revoke insert, update on public.meeting_participants from authenticated; -- added via invite_to_meeting() / join_meeting()

-- tutoring requests
create policy "requests: student reads own" on public.tutoring_requests for select to authenticated using (student_id = (select auth.uid()));
create policy "requests: tutor reads assigned or open" on public.tutoring_requests for select to authenticated
  using (tutor_id = (select auth.uid()) or (status = 'open' and tutor_id is null and public.has_role('tutor')));
create policy "requests: staff read" on public.tutoring_requests for select to authenticated using (public.is_staff());
create policy "requests: students create" on public.tutoring_requests for insert to authenticated
  with check (
    student_id = (select auth.uid()) and status = 'open' and public.has_role('student')
    and (tutor_id is null or public.user_has_role(tutor_id, 'tutor'))
  );
revoke update, delete on public.tutoring_requests from authenticated; -- through respond_to_request() / cancel_request()

-- lessons: tutor and student of the lesson only.
create policy "lessons: participants read" on public.lessons for select to authenticated
  using (tutor_id = (select auth.uid()) or student_id = (select auth.uid()));
create policy "lessons: tutor updates" on public.lessons for update to authenticated
  using (tutor_id = (select auth.uid()) and public.has_role('tutor')) with check (tutor_id = (select auth.uid()));
create policy "lessons: tutor deletes" on public.lessons for delete to authenticated using (tutor_id = (select auth.uid()));
revoke insert, update on public.lessons from authenticated;   -- created by schedule_lesson()
grant update (title, starts_at, notes, status) on public.lessons to authenticated;

-- homework: the student and the tutor it was sent to. Admins are NOT included.
create policy "homework: student or tutor reads" on public.homework for select to authenticated
  using (student_id = (select auth.uid()) or tutor_id = (select auth.uid()));
create policy "homework: student submits" on public.homework for insert to authenticated
  with check (
    student_id = (select auth.uid()) and public.has_role('student') and feedback = ''
    and split_part(file_path, '/', 1) = (select auth.uid())::text
    and (tutor_id is null or public.works_with(tutor_id, (select auth.uid())))
  );
create policy "homework: student deletes" on public.homework for delete to authenticated using (student_id = (select auth.uid()));
revoke update on public.homework from authenticated; -- feedback via give_feedback()

-- recordings: meeting members only. Admins are NOT included.
create policy "recordings: members read" on public.recordings for select to authenticated using (public.is_meeting_member(meeting_id));
create policy "recordings: host adds" on public.recordings for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and public.is_meeting_host(meeting_id) and split_part(file_path, '/', 1) = meeting_id::text);
create policy "recordings: host deletes" on public.recordings for delete to authenticated using (public.is_meeting_host(meeting_id));
revoke update on public.recordings from authenticated;

-- ===================================================================
-- Storage: private buckets
-- ===================================================================
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('homework', 'homework', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']),
  ('recordings', 'recordings', false, 52428800, array['video/webm', 'video/mp4', 'audio/webm', 'audio/mpeg'])
on conflict (id) do nothing;

create policy "homework files: student uploads to own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'homework' and (storage.foldername(name))[1] = (select auth.uid())::text and public.has_role('student'));
create policy "homework files: student or assigned tutor reads" on storage.objects for select to authenticated
  using (bucket_id = 'homework' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or exists (select 1 from public.homework h where h.file_path = name and h.tutor_id = (select auth.uid()))
  ));
create policy "homework files: student deletes own" on storage.objects for delete to authenticated
  using (bucket_id = 'homework' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "recording files: host uploads" on storage.objects for insert to authenticated
  with check (bucket_id = 'recordings' and public.is_meeting_host(((storage.foldername(name))[1])::uuid));
create policy "recording files: members read" on storage.objects for select to authenticated
  using (bucket_id = 'recordings' and public.is_meeting_member(((storage.foldername(name))[1])::uuid));
create policy "recording files: host deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'recordings' and public.is_meeting_host(((storage.foldername(name))[1])::uuid));

-- ===================================================================
-- Actions (SECURITY DEFINER with explicit checks)
-- ===================================================================

-- Change a user's role. Admins: student/tutor/professional for simple users. Super admins: everything.
create or replace function public.set_user_role(_target uuid, _role public.app_role, _enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  me uuid := (select auth.uid());
  target_is_staff boolean;
begin
  perform public.assert_staff(_role in ('admin', 'super_admin'));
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
    raise exception 'Tutors must be approved first. Review their tutor application.' using errcode = '42501';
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

-- Suspend or reactivate an account.
create or replace function public.set_user_status(_target uuid, _status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  if _status not in ('active', 'suspended') then raise exception 'Unknown status.'; end if;
  if _target = (select auth.uid()) then raise exception 'You can''t change your own account status.' using errcode = '42501'; end if;
  if exists (select 1 from public.user_roles where user_id = _target and role in ('admin', 'super_admin'))
     and not public.has_role('super_admin') then
    raise exception 'Only a super admin can suspend an administrator.' using errcode = '42501';
  end if;
  if _status = 'suspended' and exists (select 1 from public.user_roles where user_id = _target and role = 'super_admin')
     and (select count(*) from public.user_roles ur join public.profiles p on p.id = ur.user_id
          where ur.role = 'super_admin' and p.status = 'active' and ur.user_id <> _target) = 0 then
    raise exception 'You can''t suspend the last active super admin.';
  end if;
  update public.profiles set status = _status where id = _target;
  perform public.audit('user.' || _status, _target, '{}'::jsonb);
end $$;

-- Users list for administrators (includes sign-in and 2FA status, no private content).
create or replace function public.admin_list_users(_search text default '')
returns table (id uuid, email text, full_name text, status text, roles public.app_role[], created_at timestamptz,
               last_sign_in_at timestamptz, mfa_enabled boolean, pending_tutor boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  return query
    select p.id, p.email, p.full_name, p.status,
           coalesce(array_agg(ur.role order by ur.role) filter (where ur.role is not null), '{}'),
           p.created_at, u.last_sign_in_at,
           exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'),
           exists (select 1 from public.tutor_applications a where a.user_id = p.id and a.status = 'pending')
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.user_roles ur on ur.user_id = p.id
    where _search = '' or p.email ilike '%' || _search || '%' or p.full_name ilike '%' || _search || '%'
    group by p.id, u.last_sign_in_at
    order by p.created_at desc
    limit 500;
end $$;

-- Operations overview for administrators: counts and meeting metadata only, never titles or content.
create or replace function public.admin_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  return jsonb_build_object(
    'users', (select count(*) from public.profiles),
    'suspended', (select count(*) from public.profiles where status = 'suspended'),
    'by_role', (select coalesce(jsonb_object_agg(role, n), '{}'::jsonb) from (select role, count(*) n from public.user_roles group by role) t),
    'pending_tutors', (select count(*) from public.tutor_applications where status = 'pending'),
    'open_requests', (select count(*) from public.tutoring_requests where status = 'open'),
    'lessons_upcoming', (select count(*) from public.lessons where status = 'scheduled'),
    'meetings_total', (select count(*) from public.meetings),
    'meetings_by_kind', (select coalesce(jsonb_object_agg(kind, n), '{}'::jsonb) from (select kind, count(*) n from public.meetings group by kind) t),
    'no_mfa_staff', (select count(*) from public.user_roles ur where ur.role in ('admin', 'super_admin')
                      and not exists (select 1 from auth.mfa_factors f where f.user_id = ur.user_id and f.status = 'verified'))
  );
end $$;

-- Tutor approval
create or replace function public.apply_as_tutor(_subjects text[], _qualifications text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if public.has_role('tutor') then raise exception 'You are already a tutor.'; end if;
  if exists (select 1 from public.tutor_applications where user_id = (select auth.uid()) and status = 'pending') then
    raise exception 'Your application is already waiting for review.';
  end if;
  insert into public.tutor_applications (user_id, subjects, qualifications)
  values ((select auth.uid()), public.clean_subjects(_subjects), left(coalesce(_qualifications, ''), 2000))
  returning id into new_id;
  return new_id;
end $$;

create or replace function public.review_tutor_application(_application uuid, _approve boolean, _note text default '')
returns void language plpgsql security definer set search_path = '' as $$
declare app public.tutor_applications;
begin
  perform public.assert_staff(false);
  select * into app from public.tutor_applications where id = _application for update;
  if not found then raise exception 'Application not found.'; end if;
  if app.status <> 'pending' then raise exception 'This application was already reviewed.'; end if;
  if app.user_id = (select auth.uid()) then raise exception 'You can''t review your own application.' using errcode = '42501'; end if;
  update public.tutor_applications
     set status = case when _approve then 'approved' else 'rejected' end,
         review_note = left(coalesce(_note, ''), 500), reviewed_by = (select auth.uid()), reviewed_at = now()
   where id = _application;
  if _approve then
    insert into public.user_roles (user_id, role, granted_by) values (app.user_id, 'tutor', (select auth.uid())) on conflict do nothing;
    update public.profiles set subjects = app.subjects where id = app.user_id and cardinality(subjects) = 0;
  end if;
  perform public.audit(case when _approve then 'tutor.approve' else 'tutor.reject' end, app.user_id, jsonb_build_object('application', _application));
end $$;

-- Low-privilege roles a user may add to themselves. Never tutor or admin.
create or replace function public.add_self_role(_role public.app_role)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if _role not in ('student', 'professional') then
    raise exception 'That role needs approval from an administrator.' using errcode = '42501';
  end if;
  insert into public.user_roles (user_id, role) values ((select auth.uid()), _role) on conflict do nothing;
end $$;

-- Public tutor directory: approved, active tutors only, no emails.
create or replace function public.list_tutors()
returns table (id uuid, full_name text, bio text, subjects text[])
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, p.bio, p.subjects
  from public.profiles p join public.user_roles ur on ur.user_id = p.id and ur.role = 'tutor'
  where p.status = 'active'
  order by p.full_name;
$$;

-- Names (only) of people you actually work with.
create or replace function public.get_display_names(_ids uuid[])
returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.profiles p
  where p.id = any(_ids) and (
       p.id = (select auth.uid())
    or public.is_staff()
    or public.user_has_role(p.id, 'tutor')
    or exists (select 1 from public.tutoring_requests r where r.student_id = p.id and (r.tutor_id = (select auth.uid()) or (r.status = 'open' and r.tutor_id is null and public.has_role('tutor'))))
    or exists (select 1 from public.tutoring_requests r where r.tutor_id = p.id and r.student_id = (select auth.uid()))
    or exists (select 1 from public.meeting_participants a join public.meeting_participants b on a.meeting_id = b.meeting_id
               where a.user_id = p.id and b.user_id = (select auth.uid()))
    or exists (select 1 from public.meetings m join public.meeting_participants b on b.meeting_id = m.id
               where (m.host_id = p.id and b.user_id = (select auth.uid())) or (m.host_id = (select auth.uid()) and b.user_id = p.id))
  );
$$;

-- Tutoring requests: respond / cancel
create or replace function public.respond_to_request(_request uuid, _accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.tutoring_requests;
begin
  if not public.has_role('tutor') then raise exception 'Only approved tutors can respond to requests.' using errcode = '42501'; end if;
  select * into r from public.tutoring_requests where id = _request for update;
  if not found then raise exception 'Request not found.'; end if;
  if r.status <> 'open' then raise exception 'This request is no longer open.'; end if;
  if r.tutor_id is not null and r.tutor_id <> (select auth.uid()) then raise exception 'This request was sent to another tutor.' using errcode = '42501'; end if;
  if r.student_id = (select auth.uid()) then raise exception 'You can''t accept your own request.'; end if;
  if _accept then
    update public.tutoring_requests set status = 'accepted', tutor_id = (select auth.uid()) where id = _request;
  elsif r.tutor_id = (select auth.uid()) then
    update public.tutoring_requests set status = 'declined' where id = _request;
  else
    raise exception 'Open requests can only be accepted. Leave it for another tutor.';
  end if;
end $$;

create or replace function public.cancel_request(_request uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.tutoring_requests set status = 'cancelled'
   where id = _request and student_id = (select auth.uid()) and status in ('open', 'accepted');
  if not found then raise exception 'Request not found or can''t be cancelled.'; end if;
end $$;

-- Meeting codes
create or replace function public.new_meeting_code()
returns text language plpgsql volatile set search_path = '' as $$
declare
  letters text := 'abcdefghijkmnpqrstuvwxyz';
  b bytea; s text; i int;
begin
  loop
    b := extensions.gen_random_bytes(10); s := '';
    for i in 0..9 loop s := s || substr(letters, (get_byte(b, i) % 24) + 1, 1); end loop;
    s := substr(s, 1, 3) || '-' || substr(s, 4, 4) || '-' || substr(s, 8, 3);
    exit when not exists (select 1 from public.meetings where code = s);
  end loop;
  return s;
end $$;

create or replace function public.create_meeting(_title text, _kind text, _access text, _scheduled_at timestamptz default null)
returns public.meetings language plpgsql security definer set search_path = '' as $$
declare m public.meetings;
begin
  if not public.is_active_user() or not (public.has_role('tutor') or public.has_role('professional') or public.has_role('admin') or public.has_role('super_admin')) then
    raise exception 'Your role can''t host meetings.' using errcode = '42501';
  end if;
  if _kind = 'lesson' and not public.has_role('tutor') then raise exception 'Only tutors can create lessons.' using errcode = '42501'; end if;
  insert into public.meetings (code, host_id, title, kind, access, scheduled_at)
  values (public.new_meeting_code(), (select auth.uid()), left(trim(_title), 120), coalesce(_kind, 'meeting'), coalesce(_access, 'invited'), _scheduled_at)
  returning * into m;
  return m;
end $$;

create or replace function public.invite_to_meeting(_meeting uuid, _email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if not public.is_meeting_host(_meeting) then raise exception 'Only the host can invite people.' using errcode = '42501'; end if;
  select id into uid from public.profiles where lower(email) = lower(trim(_email)) and status = 'active';
  if uid is null then return false; end if;
  insert into public.meeting_participants (meeting_id, user_id) values (_meeting, uid) on conflict do nothing;
  return true;
end $$;

-- Used by the signaling server before letting someone into a room.
--   open    = not a registered meeting (quick ad-hoc room)
--   allowed = host or participant (signed-in meetings add the caller as a participant)
--   signin  = registered meeting, caller not signed in
--   denied  = registered meeting, caller not invited
create or replace function public.join_meeting(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare m public.meetings; uid uuid := (select auth.uid());
begin
  if p_code !~ '^[a-z]{3}-[a-z]{4}-[a-z]{3}$' then return jsonb_build_object('status', 'denied'); end if;
  select * into m from public.meetings where code = p_code;
  if not found then return jsonb_build_object('status', 'open'); end if;
  if uid is null then return jsonb_build_object('status', 'signin'); end if;
  if not public.is_active_user() then return jsonb_build_object('status', 'denied'); end if;
  if m.host_id = uid or exists (select 1 from public.meeting_participants where meeting_id = m.id and user_id = uid) then
    return jsonb_build_object('status', 'allowed', 'title', m.title, 'host', m.host_id = uid);
  end if;
  if m.access = 'signed_in' then
    insert into public.meeting_participants (meeting_id, user_id) values (m.id, uid) on conflict do nothing;
    return jsonb_build_object('status', 'allowed', 'title', m.title, 'host', false);
  end if;
  return jsonb_build_object('status', 'denied');
end $$;

-- Lessons: a tutor schedules a lesson for an accepted request; creates a private meeting for the two of them.
create or replace function public.schedule_lesson(_request uuid, _title text, _starts_at timestamptz)
returns public.lessons language plpgsql security definer set search_path = '' as $$
declare r public.tutoring_requests; m public.meetings; l public.lessons;
begin
  if not public.has_role('tutor') then raise exception 'Only tutors can schedule lessons.' using errcode = '42501'; end if;
  select * into r from public.tutoring_requests where id = _request;
  if not found or r.tutor_id <> (select auth.uid()) or r.status <> 'accepted' then
    raise exception 'Accept the request before scheduling a lesson.' using errcode = '42501';
  end if;
  insert into public.meetings (code, host_id, title, kind, access, scheduled_at)
  values (public.new_meeting_code(), (select auth.uid()), left(coalesce(nullif(trim(_title), ''), r.subject), 120), 'lesson', 'invited', _starts_at)
  returning * into m;
  insert into public.meeting_participants (meeting_id, user_id) values (m.id, r.student_id);
  insert into public.lessons (tutor_id, student_id, request_id, meeting_id, title, starts_at)
  values ((select auth.uid()), r.student_id, r.id, m.id, m.title, _starts_at)
  returning * into l;
  return l;
end $$;

-- Homework feedback from the assigned tutor.
create or replace function public.give_feedback(_homework uuid, _feedback text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.homework set feedback = left(coalesce(_feedback, ''), 4000)
   where id = _homework and tutor_id = (select auth.uid()) and public.has_role('tutor');
  if not found then raise exception 'Homework not found or not assigned to you.' using errcode = '42501'; end if;
end $$;

-- First super admin. Not callable from the app: run it from the SQL editor.
create or replace function public.bootstrap_super_admin(_email text)
returns text language plpgsql security definer set search_path = '' as $$
declare uid uuid;
begin
  if exists (select 1 from public.user_roles where role = 'super_admin') then
    return 'A super admin already exists. Use the app to grant more.';
  end if;
  select id into uid from public.profiles where lower(email) = lower(_email);
  if uid is null then return 'No account with that email. Register first.'; end if;
  insert into public.user_roles (user_id, role) values (uid, 'super_admin') on conflict do nothing;
  insert into public.audit_log (actor_id, action, target_id) values (null, 'bootstrap.super_admin', uid);
  return 'Super admin granted.';
end $$;

-- ===================================================================
-- Function privileges
-- ===================================================================
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_super_admin(text) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.handle_user_email_change() from authenticated;
revoke execute on function public.audit(text, uuid, jsonb) from authenticated;
grant execute on function public.join_meeting(text) to anon;           -- signaling check for signed-out visitors
grant execute on function public.list_tutors() to anon;                 -- public tutor directory
alter default privileges in schema public revoke execute on functions from public, anon;
