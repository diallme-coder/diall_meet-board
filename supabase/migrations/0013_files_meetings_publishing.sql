-- 0013 Files, meetings and publishing.
--  * Malware scan records and file access by Study Circle membership (new private "materials" bucket for
--    assignment worksheets). Other people open a file only after a clean scan (switch: file_scan).
--  * Meetings: waiting room, host-only screen sharing, recording with consent (switch: recording_consent).
--  * Preview before publishing: assignment drafts with attachments, circle announcements, quiz/exam type,
--    and validation functions that list errors and warnings before anything is published.
--  * Guided onboarding progress.

-- ================================================================= files
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('materials', 'materials', false, 20971520, array['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
on conflict (id) do nothing;

create table if not exists private.file_scans (
  object_id uuid primary key,
  bucket text not null,
  name text not null,
  owner_id uuid,
  status text not null check (status in ('clean', 'infected', 'rejected', 'error')),
  engine text not null default '' check (char_length(engine) <= 80),
  signature text not null default '' check (char_length(signature) <= 200),
  sha256 text check (sha256 ~ '^[0-9a-f]{64}$'),
  size bigint,
  scanned_at timestamptz not null default now()
);
create index if not exists file_scans_name on private.file_scans (bucket, name);

-- Clean scan for exactly this stored object (a re-upload under the same name is a new object and needs a new scan).
create or replace function private.file_ok(_bucket text, _name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select (not private.sec_on('file_scan'))
      or exists (select 1 from storage.objects o join private.file_scans f on f.object_id = o.id
                  where o.bucket_id = _bucket and o.name = _name and f.status = 'clean');
$$;

-- The web server records each scan after uploading a clean file (or after refusing one).
create or replace function public.record_file_scan(_secret text, _r jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare oid_ uuid; st text := _r ->> 'status'; b text := _r ->> 'bucket'; nm text := _r ->> 'name'; uid uuid := nullif(_r ->> 'owner_id', '')::uuid;
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if st not in ('clean', 'infected', 'rejected', 'error') then raise exception 'Bad status.'; end if;
  if st = 'clean' then
    select o.id into oid_ from storage.objects o where o.bucket_id = b and o.name = nm;
    if oid_ is null then raise exception 'File not found.'; end if;
    insert into private.file_scans (object_id, bucket, name, owner_id, status, engine, signature, sha256, size)
    values (oid_, b, nm, uid, 'clean', left(coalesce(_r ->> 'engine', ''), 80), '', nullif(_r ->> 'sha256', ''), nullif(_r ->> 'size', '')::bigint)
    on conflict (object_id) do update set status = 'clean', engine = excluded.engine, scanned_at = now();
    return jsonb_build_object('object_id', oid_);
  end if;
  perform private.log_event(case st when 'infected' then 'malware_detected' when 'rejected' then 'file_rejected' else 'file_scan_error' end,
    case st when 'infected' then 'critical' when 'rejected' then 'low' else 'medium' end, 'scanner', uid, uid,
    jsonb_build_object('bucket', b, 'signature', left(_r ->> 'signature', 200), 'sha256', _r ->> 'sha256', 'reason', left(_r ->> 'reason', 120), 'size', _r ->> 'size'),
    _r ->> 'ip_hash', _r ->> 'ip_prefix', _r ->> 'user_agent', '/api/files/upload');
  return jsonb_build_object('logged', true);
end $$;

-- Scan state of files the caller uploaded or hosts (others only ever see clean files).
create or replace function public.file_status(_bucket text, _names text[])
returns table (name text, status text) language sql stable security definer set search_path = '' as $$
  select n, coalesce((select f.status from storage.objects o join private.file_scans f on f.object_id = o.id where o.bucket_id = _bucket and o.name = n),
                     case when exists (select 1 from storage.objects o where o.bucket_id = _bucket and o.name = n) then 'pending' else 'missing' end)
    from unnest(coalesce(_names, '{}')) n
   where split_part(n, '/', 1) = (select auth.uid())::text
      or (_bucket = 'recordings' and split_part(n, '/', 1) ~ '^[0-9a-f-]{36}$' and public.is_meeting_host(split_part(n, '/', 1)::uuid));
$$;

-- ================================================================= assignment drafts and attachments
alter table public.assignments add column if not exists status text not null default 'published' check (status in ('draft', 'published'));
alter table public.assignments add column if not exists published_at timestamptz;
update public.assignments set published_at = created_at where published_at is null and status = 'published';

-- Students see (and submit for) published assignments only.
create or replace function private.assigned_to(_a public.assignments, _student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _a.status = 'published' and (_a.student_id = _student or exists (select 1 from public.circle_members m where m.circle_id = _a.circle_id and m.student_id = _student and m.status = 'active'));
$$;
create or replace function private.assignment_visible(_a public.assignments, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _a.tutor_id = _uid or (_a.status = 'published' and (
      _a.student_id = _uid or private.is_parent_of(_a.student_id)
      or exists (select 1 from public.circle_members m where m.circle_id = _a.circle_id and m.status = 'active'
                  and (m.student_id = _uid or private.is_parent_of(m.student_id)))));
$$;
drop policy if exists "assignments: tutor, assigned students and their parents read" on public.assignments;
create policy "assignments: tutor, assigned students and their parents read" on public.assignments for select to authenticated
  using (private.assignment_visible(assignments, (select auth.uid())));

create table if not exists public.assignment_files (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references public.assignments (id) on delete cascade,
  file_path text not null unique check (char_length(file_path) <= 300),
  file_name text not null default '' check (char_length(file_name) <= 200),
  size bigint,
  created_at timestamptz not null default now()
);
create index if not exists assignment_files_a on public.assignment_files (assignment_id);
alter table public.assignment_files enable row level security;
create policy "assignment files: whoever sees the assignment" on public.assignment_files for select to authenticated
  using (exists (select 1 from public.assignments a where a.id = assignment_id and private.assignment_visible(a, (select auth.uid()))));
revoke insert, update, delete on public.assignment_files from authenticated, anon;

-- materials bucket: professionals upload into their own folder; students and parents open files of
-- published assignments they can see, once scanned clean.
drop policy if exists "materials: professional uploads own" on storage.objects;
create policy "materials: professional uploads own" on storage.objects for insert to authenticated
  with check (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text and public.has_role('tutor'));
drop policy if exists "materials: owner or assigned reads" on storage.objects;
create policy "materials: owner or assigned reads" on storage.objects for select to authenticated
  using (bucket_id = 'materials' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (private.file_ok(bucket_id, name) and exists (select 1 from public.assignment_files f join public.assignments a on a.id = f.assignment_id
                                                      where f.file_path = name and private.assignment_visible(a, (select auth.uid()))))));
drop policy if exists "materials: owner deletes" on storage.objects;
create policy "materials: owner deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'materials' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Homework and recordings: other people need a clean scan too.
drop policy if exists "homework files: student or assigned tutor reads" on storage.objects;
create policy "homework files: student or assigned tutor reads" on storage.objects for select to authenticated
  using (bucket_id = 'homework' and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (private.file_ok(bucket_id, name) and exists (select 1 from public.homework h where h.file_path = name and h.tutor_id = (select auth.uid())))
  ));
drop policy if exists "recording files: members read" on storage.objects;
create policy "recording files: members read" on storage.objects for select to authenticated
  using (bucket_id = 'recordings' and (
    public.is_meeting_host(((storage.foldername(name))[1])::uuid)
    or (public.is_meeting_member(((storage.foldername(name))[1])::uuid) and private.file_ok(bucket_id, name))));

-- ================================================================= meetings
alter table public.meetings add column if not exists waiting_room boolean not null default false;
alter table public.meetings add column if not exists screen_share text not null default 'everyone' check (screen_share in ('everyone', 'host'));
alter table public.meetings add column if not exists recording text not null default 'off' check (recording in ('off', 'consent'));

create table if not exists public.meeting_admissions (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'waiting' check (status in ('waiting', 'admitted', 'denied')),
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  primary key (meeting_id, user_id)
);
alter table public.meeting_admissions enable row level security;
create policy "admissions: own or host reads" on public.meeting_admissions for select to authenticated
  using (user_id = (select auth.uid()) or public.is_meeting_host(meeting_id));
revoke insert, update, delete on public.meeting_admissions from authenticated, anon;

create table if not exists public.recording_consents (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  consented_at timestamptz not null default now(),
  primary key (meeting_id, user_id)
);
alter table public.recording_consents enable row level security;
create policy "consents: own or host reads" on public.recording_consents for select to authenticated
  using (user_id = (select auth.uid()) or public.is_meeting_host(meeting_id));
revoke insert, update, delete on public.recording_consents from authenticated, anon;

-- Keep the existing access rules and add the waiting room, screen-share policy, recording mode and denial logging.
do $$
begin
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'join_meeting_base') then
    alter function public.join_meeting(text) set schema private;
    alter function private.join_meeting(text) rename to join_meeting_base;
    revoke execute on function private.join_meeting_base(text) from public, anon, authenticated;
  end if;
end $$;
create or replace function public.join_meeting(p_code text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb := private.join_meeting_base(p_code); m public.meetings; uid uuid := (select auth.uid()); st text;
begin
  select * into m from public.meetings where code = p_code;
  if not found then return r; end if;
  if r ->> 'status' = 'denied' and uid is not null then
    perform private.log_event('access_denied', 'low', 'database', uid, m.host_id,
      jsonb_build_object('what', 'meeting', 'meeting', m.id::text, 'reason', coalesce(r ->> 'reason', '')));
  end if;
  if r ->> 'status' <> 'allowed' then return r; end if;
  if not coalesce((r ->> 'host')::boolean, false) then
    if m.waiting_room then
      select a.status into st from public.meeting_admissions a where a.meeting_id = m.id and a.user_id = uid;
      if st is null then
        insert into public.meeting_admissions (meeting_id, user_id) values (m.id, uid) on conflict do nothing;
        perform private.notify(m.host_id, 'meeting', private.first_name(uid) || ' is waiting to join', '“' || left(m.title, 80) || '”. Let them in from the meeting.', '', null,
          'wait:' || m.id || ':' || uid || ':' || to_char(now(), 'YYYYMMDDHH24'));
        return jsonb_build_object('status', 'waiting', 'title', m.title);
      elsif st = 'waiting' then
        update public.meeting_admissions set requested_at = now() where meeting_id = m.id and user_id = uid;
        return jsonb_build_object('status', 'waiting', 'title', m.title);
      elsif st = 'denied' then
        return jsonb_build_object('status', 'denied', 'reason', 'host');
      end if;
    end if;
    if m.screen_share = 'host' then
      r := jsonb_set(r, '{perms}', coalesce(r -> 'perms', '{}'::jsonb) || '{"screen": false}'::jsonb, true);
    end if;
  end if;
  return r || jsonb_build_object('recording', m.recording, 'waiting_room', m.waiting_room, 'screen_share', m.screen_share,
    'consented', exists (select 1 from public.recording_consents c where c.meeting_id = m.id and c.user_id = uid));
end $$;
grant execute on function public.join_meeting(text) to anon, authenticated;

create or replace function public.update_meeting_settings(_meeting uuid, _waiting boolean, _screen text, _recording text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_meeting_host(_meeting) then raise exception 'Only the host can change meeting settings.' using errcode = '42501'; end if;
  if _screen not in ('everyone', 'host') or _recording not in ('off', 'consent') then raise exception 'Unknown setting.'; end if;
  update public.meetings set waiting_room = coalesce(_waiting, false), screen_share = _screen, recording = _recording where id = _meeting;
  if _recording = 'off' then delete from public.recording_consents where meeting_id = _meeting; end if;
end $$;

create or replace function public.meeting_waiting(p_code text)
returns table (user_id uuid, name text, status text, requested_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select a.user_id, p.full_name, a.status, a.requested_at
    from public.meetings m join public.meeting_admissions a on a.meeting_id = m.id join public.profiles p on p.id = a.user_id
   where m.code = p_code and m.host_id = (select auth.uid()) and a.status = 'waiting' and a.requested_at > now() - interval '3 hours'
   order by a.requested_at;
$$;

create or replace function public.admit_to_meeting(p_code text, _user uuid, _admit boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.meetings;
begin
  select * into m from public.meetings where code = p_code;
  if not found or m.host_id <> (select auth.uid()) then raise exception 'Only the host can let people in.' using errcode = '42501'; end if;
  update public.meeting_admissions set status = case when _admit then 'admitted' else 'denied' end, decided_at = now(), decided_by = (select auth.uid())
   where meeting_id = m.id and user_id = _user;
  if not found then raise exception 'That person isn''t waiting.'; end if;
end $$;

-- People let in stay admitted for this meeting; the host can reset the waiting room.
create or replace function public.reset_waiting_room(_meeting uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_meeting_host(_meeting) then raise exception 'Only the host can do this.' using errcode = '42501'; end if;
  delete from public.meeting_admissions where meeting_id = _meeting;
end $$;

create or replace function public.give_recording_consent(p_code text, _consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.meetings; uid uuid := (select auth.uid());
begin
  select * into m from public.meetings where code = p_code;
  if not found or uid is null then raise exception 'Meeting not found.'; end if;
  if not (m.host_id = uid or exists (select 1 from public.meeting_participants where meeting_id = m.id and user_id = uid)
          or exists (select 1 from public.meeting_admissions where meeting_id = m.id and user_id = uid and status = 'admitted')) then
    raise exception 'Join the meeting first.' using errcode = '42501';
  end if;
  if _consent then insert into public.recording_consents (meeting_id, user_id) values (m.id, uid) on conflict do nothing;
  else delete from public.recording_consents where meeting_id = m.id and user_id = uid; end if;
  insert into public.audit_log (actor_id, action, target_id, details) values (uid, case when _consent then 'recording.consented' else 'recording.consent_withdrawn' end, m.id, '{}'::jsonb);
end $$;

drop policy if exists "recordings: host adds" on public.recordings;
create policy "recordings: host adds" on public.recordings for insert to authenticated
  with check (uploaded_by = (select auth.uid()) and public.is_meeting_host(meeting_id) and split_part(file_path, '/', 1) = meeting_id::text
              and (not private.sec_on('recording_consent') or exists (select 1 from public.meetings m where m.id = meeting_id and m.recording = 'consent')));

-- ================================================================= publishing: assignments
create or replace function public.save_assignment(_id uuid, _title text, _subject text, _instructions text, _due timestamptz, _student uuid default null, _circle uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); aid uuid := _id; a public.assignments;
begin
  if not public.has_role('tutor') then raise exception 'Only professionals can assign work.' using errcode = '42501'; end if;
  if (_student is null) = (_circle is null) then raise exception 'Choose one student or one Study Circle.'; end if;
  if _circle is not null and not exists (select 1 from public.study_circles where id = _circle and tutor_id = uid) then
    raise exception 'That isn''t your Study Circle.' using errcode = '42501';
  end if;
  if _student is not null and not (private.works_with(uid, _student)
       or exists (select 1 from public.study_circles c join public.circle_members m on m.circle_id = c.id
                  where c.tutor_id = uid and m.student_id = _student and m.status = 'active')) then
    raise exception 'You can assign work only to your own students.' using errcode = '42501';
  end if;
  if aid is not null then
    select * into a from public.assignments where id = aid and tutor_id = uid for update;
    if not found then raise exception 'Assignment not found.'; end if;
    if a.status <> 'draft' then raise exception 'Published assignments can''t be edited.'; end if;
    update public.assignments set title = left(coalesce(nullif(btrim(_title), ''), 'Untitled'), 120), subject = left(btrim(coalesce(_subject, '')), 80),
      instructions = left(coalesce(_instructions, ''), 4000), due_at = _due, student_id = _student, circle_id = _circle where id = aid;
  else
    insert into public.assignments (tutor_id, student_id, circle_id, title, subject, instructions, due_at, status, published_at)
    values (uid, _student, _circle, left(coalesce(nullif(btrim(_title), ''), 'Untitled'), 120), left(btrim(coalesce(_subject, '')), 80), left(coalesce(_instructions, ''), 4000), _due, 'draft', null)
    returning id into aid;
  end if;
  return aid;
end $$;

create or replace function public.attach_assignment_file(_assignment uuid, _path text, _name text, _size bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare fid uuid;
begin
  if not exists (select 1 from public.assignments where id = _assignment and tutor_id = (select auth.uid()) and status = 'draft') then
    raise exception 'Attach files to your own draft assignments.' using errcode = '42501';
  end if;
  if split_part(_path, '/', 1) <> (select auth.uid())::text or not exists (select 1 from storage.objects where bucket_id = 'materials' and name = _path) then
    raise exception 'Upload the file first.';
  end if;
  if (select count(*) from public.assignment_files where assignment_id = _assignment) >= 10 then raise exception 'Up to 10 files per assignment.'; end if;
  insert into public.assignment_files (assignment_id, file_path, file_name, size) values (_assignment, _path, left(coalesce(_name, ''), 200), _size) returning id into fid;
  return fid;
end $$;

create or replace function public.remove_assignment_file(_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare p text;
begin
  delete from public.assignment_files f using public.assignments a
   where f.id = _id and a.id = f.assignment_id and a.tutor_id = (select auth.uid()) and a.status = 'draft'
  returning f.file_path into p;
  if p is null then raise exception 'File not found.'; end if;
  return p;
end $$;

-- Errors block publishing; warnings are shown in the preview.
create or replace function public.validate_assignment(_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.assignments; err jsonb := '[]'; warn jsonb := '[]'; n int; f record; st text;
begin
  select * into a from public.assignments where id = _id and tutor_id = (select auth.uid());
  if not found then raise exception 'Assignment not found.'; end if;
  if btrim(a.title) = '' or a.title = 'Untitled' then err := err || '["Give the assignment a title."]'; end if;
  if btrim(a.instructions) = '' and not exists (select 1 from public.assignment_files where assignment_id = _id) then
    err := err || '["Add instructions or attach a file, so students know what to do."]';
  end if;
  if a.due_at is not null and a.due_at < now() + interval '10 minutes' then err := err || '["The due date is in the past. Choose a later date."]'; end if;
  if a.due_at is null then warn := warn || '["There is no due date."]'; end if;
  if a.circle_id is not null then
    if not exists (select 1 from public.study_circles where id = a.circle_id and tutor_id = a.tutor_id) then err := err || '["You no longer run this Study Circle."]'; end if;
    select count(*) into n from public.circle_members where circle_id = a.circle_id and status = 'active';
    if n = 0 then err := err || '["The Study Circle has no active students yet."]'; end if;
    if exists (select 1 from public.circle_members where circle_id = a.circle_id and status <> 'active' and status not in ('declined', 'removed')) then
      warn := warn || '["Some students are still waiting for parent approval and won''t see this until they''re approved."]';
    end if;
  else
    n := 1;
    if not (private.works_with(a.tutor_id, a.student_id) or exists (select 1 from public.study_circles c join public.circle_members m on m.circle_id = c.id
             where c.tutor_id = a.tutor_id and m.student_id = a.student_id and m.status = 'active')) then
      err := err || '["You no longer work with this student."]'; n := 0;
    end if;
  end if;
  for f in select * from public.assignment_files where assignment_id = _id loop
    select coalesce((select s.status from storage.objects o join private.file_scans s on s.object_id = o.id where o.bucket_id = 'materials' and o.name = f.file_path),
                    case when exists (select 1 from storage.objects o where o.bucket_id = 'materials' and o.name = f.file_path) then 'pending' else 'missing' end) into st;
    if st = 'missing' then err := err || jsonb_build_array('“' || f.file_name || '” is missing. Remove it and upload it again.');
    elsif st in ('infected', 'rejected', 'error') then err := err || jsonb_build_array('“' || f.file_name || '” was blocked by the malware check. Remove it.');
    elsif st = 'pending' then
      if private.sec_on('file_scan') then err := err || jsonb_build_array('“' || f.file_name || '” hasn''t been checked for malware, so students can''t open it. Upload it again.');
      else warn := warn || jsonb_build_array('“' || f.file_name || '” hasn''t been checked for malware.'); end if;
    end if;
  end loop;
  return jsonb_build_object('errors', err, 'warnings', warn, 'recipients', n, 'status', a.status);
end $$;

create or replace function public.publish_assignment(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb; a public.assignments; r record;
begin
  select * into a from public.assignments where id = _id and tutor_id = (select auth.uid()) for update;
  if not found then raise exception 'Assignment not found.'; end if;
  if a.status <> 'draft' then raise exception 'This assignment is already published.'; end if;
  v := public.validate_assignment(_id);
  if jsonb_array_length(v -> 'errors') > 0 then raise exception '%', v -> 'errors' ->> 0; end if;
  update public.assignments set status = 'published', published_at = now() where id = _id;
  for r in select a.student_id as sid where a.student_id is not null
           union select m.student_id from public.circle_members m where m.circle_id = a.circle_id and m.status = 'active' loop
    perform private.notify(r.sid, 'assignment', 'New assignment: ' || left(a.title, 80),
      case when a.due_at is not null then 'Due ' || to_char(a.due_at at time zone 'utc', 'Mon DD, HH24:MI') || ' UTC.' else 'No due date.' end, '#student/assignments', null, 'asg:' || _id);
    perform private.notify_parents(r.sid, 'assignment', private.first_name(r.sid) || ' has a new assignment', '“' || left(a.title, 80) || '”.', '#parent/progress', 'asg:' || _id);
  end loop;
end $$;

-- ================================================================= publishing: announcements
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 4000),
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'published')),
  publish_at timestamptz,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists announcements_circle on public.announcements (circle_id, published_at desc);
alter table public.announcements enable row level security;
create policy "announcements: author, circle members and their parents read" on public.announcements for select to authenticated
  using (tutor_id = (select auth.uid()) or (status = 'published' and exists (
    select 1 from public.circle_members m where m.circle_id = announcements.circle_id and m.status = 'active'
       and (m.student_id = (select auth.uid()) or private.is_parent_of(m.student_id)))));
revoke insert, update, delete on public.announcements from authenticated, anon;

create or replace function public.save_announcement(_id uuid, _circle uuid, _title text, _body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); aid uuid := _id;
begin
  if not public.has_role('tutor') then raise exception 'Only professionals can post announcements.' using errcode = '42501'; end if;
  if not exists (select 1 from public.study_circles where id = _circle and tutor_id = uid) then raise exception 'Choose one of your Study Circles.' using errcode = '42501'; end if;
  if aid is null then
    insert into public.announcements (circle_id, tutor_id, title, body) values (_circle, uid, left(coalesce(nullif(btrim(_title), ''), 'Untitled'), 120), left(coalesce(_body, ''), 4000))
    returning id into aid;
  else
    update public.announcements set circle_id = _circle, title = left(coalesce(nullif(btrim(_title), ''), 'Untitled'), 120), body = left(coalesce(_body, ''), 4000), updated_at = now()
     where id = aid and tutor_id = uid and status in ('draft', 'scheduled');
    if not found then raise exception 'Published announcements can''t be edited.'; end if;
  end if;
  return aid;
end $$;

create or replace function public.validate_announcement(_id uuid, _publish_at timestamptz default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.announcements; err jsonb := '[]'; warn jsonb := '[]'; n int;
begin
  select * into a from public.announcements where id = _id and tutor_id = (select auth.uid());
  if not found then raise exception 'Announcement not found.'; end if;
  if a.title = 'Untitled' or btrim(a.title) = '' then err := err || '["Give the announcement a title."]'; end if;
  if btrim(a.body) = '' then err := err || '["Write the announcement."]'; end if;
  if _publish_at is not null and _publish_at < now() then err := err || '["The scheduled time is in the past."]'; end if;
  if not exists (select 1 from public.study_circles where id = a.circle_id and tutor_id = a.tutor_id) then err := err || '["You no longer run this Study Circle."]'; end if;
  select count(*) into n from public.circle_members where circle_id = a.circle_id and status = 'active';
  if n = 0 then warn := warn || '["The Study Circle has no active students yet, so nobody will see it now."]'; end if;
  if a.body ~* '(https?://|www\.)' then warn := warn || '["The announcement contains a link. Check it goes where you expect."]'; end if;
  return jsonb_build_object('errors', err, 'warnings', warn, 'recipients', n, 'status', a.status);
end $$;

create or replace function private.announce(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.announcements; r record;
begin
  update public.announcements set status = 'published', published_at = now() where id = _id and status <> 'published' returning * into a;
  if not found then return; end if;
  for r in select m.student_id from public.circle_members m where m.circle_id = a.circle_id and m.status = 'active' loop
    perform private.notify(r.student_id, 'announcement', left(a.title, 120), left(a.body, 200), '#student/circles', null, 'ann:' || _id);
    perform private.notify_parents(r.student_id, 'announcement', 'Study Circle: ' || left(a.title, 100), left(a.body, 200), '#parent/circles', 'ann:' || _id);
  end loop;
end $$;

create or replace function public.publish_announcement(_id uuid, _publish_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v jsonb;
begin
  if not exists (select 1 from public.announcements where id = _id and tutor_id = (select auth.uid()) and status in ('draft', 'scheduled')) then
    raise exception 'Announcement not found or already published.';
  end if;
  v := public.validate_announcement(_id, _publish_at);
  if jsonb_array_length(v -> 'errors') > 0 then raise exception '%', v -> 'errors' ->> 0; end if;
  if _publish_at is not null and _publish_at > now() + interval '1 minute' then
    update public.announcements set status = 'scheduled', publish_at = _publish_at, updated_at = now() where id = _id;
  else
    perform private.announce(_id);
  end if;
end $$;

create or replace function public.delete_announcement(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.announcements where id = _id and tutor_id = (select auth.uid());
  if not found then raise exception 'Announcement not found.'; end if;
end $$;

create or replace function private.publishing_jobs()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select id from public.announcements where status = 'scheduled' and publish_at <= now() limit 200 loop
    perform private.announce(r.id);
  end loop;
end $$;

-- ================================================================= quizzes and exams
alter table public.quizzes add column if not exists kind text not null default 'quiz' check (kind in ('quiz', 'exam'));

create or replace function public.set_quiz_kind(_quiz uuid, _kind text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if _kind not in ('quiz', 'exam') then raise exception 'Choose quiz or exam.'; end if;
  update public.quizzes set kind = _kind, updated_at = now() where id = _quiz and tutor_id = (select auth.uid()) and status = 'draft';
  if not found then raise exception 'Quiz not found, or it is already published.'; end if;
end $$;

create or replace function public.validate_quiz(_quiz uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare q public.quizzes; err jsonb := '[]'; warn jsonb := '[]'; n int; bad int; nq int;
begin
  select * into q from public.quizzes where id = _quiz and tutor_id = (select auth.uid());
  if not found then raise exception 'Quiz not found.'; end if;
  if btrim(q.title) = '' then err := err || '["Give the quiz a title."]'; end if;
  select count(*) into nq from public.quiz_questions where quiz_id = _quiz;
  if nq = 0 then err := err || '["Add at least one question."]'; end if;
  select count(*) into bad from public.quiz_questions x
   where x.quiz_id = _quiz and (x.correct_index < 0 or x.correct_index >= jsonb_array_length(x.options) or jsonb_array_length(x.options) < 2 or btrim(x.prompt) = '');
  if bad > 0 then err := err || jsonb_build_array(bad || ' question(s) have no valid answer key.'); end if;
  select count(*) into bad from public.quiz_questions where quiz_id = _quiz and not reviewed;
  if bad > 0 then err := err || jsonb_build_array(bad || ' AI-written question(s) still need your check.'); end if;
  if q.circle_id is null or not exists (select 1 from public.study_circles where id = q.circle_id and tutor_id = q.tutor_id) then
    err := err || '["Choose one of your Study Circles."]'; n := 0;
  else
    select count(*) into n from public.circle_members m where m.circle_id = q.circle_id and m.status = 'active'
       and (q.assign_all or exists (select 1 from public.quiz_assignees a where a.quiz_id = q.id and a.student_id = m.student_id));
    if n = 0 then err := err || '["Nobody would receive this quiz: the circle has no active students, or none of the selected students are active."]'; end if;
    if not q.assign_all and exists (select 1 from public.quiz_assignees a where a.quiz_id = q.id
         and not exists (select 1 from public.circle_members m where m.circle_id = q.circle_id and m.student_id = a.student_id and m.status = 'active')) then
      err := err || '["Some selected students are no longer active members of the circle."]';
    end if;
  end if;
  if q.due_at is not null and q.due_at < now() then err := err || '["The deadline is in the past."]'; end if;
  if q.due_at is not null and q.publish_at is not null and q.publish_at >= q.due_at then err := err || '["The quiz would open after its deadline."]'; end if;
  if q.kind = 'exam' then
    if q.time_limit_minutes is null then warn := warn || '["Exams usually have a time limit."]'; end if;
    if q.max_attempts > 1 then warn := warn || '["Exams usually allow one attempt."]'; end if;
    if q.results_visibility = 'immediate' then warn := warn || '["Consider releasing exam scores yourself after you review them."]'; end if;
  end if;
  if nq > 0 and (select count(distinct correct_index) from public.quiz_questions where quiz_id = _quiz and kind = 'mcq') = 1 and nq >= 4 then
    warn := warn || '["Every multiple-choice answer is in the same position. Students may notice the pattern."]';
  end if;
  return jsonb_build_object('errors', err, 'warnings', warn, 'recipients', coalesce(n, 0), 'questions', nq, 'kind', q.kind, 'status', q.status);
end $$;

-- Quiz or exam label for students and parents (only for quizzes they can see).
create or replace function public.quiz_kinds(_ids uuid[])
returns table (id uuid, kind text) language sql stable security definer set search_path = '' as $$
  select q.id, q.kind from public.quizzes q
   where q.id = any(coalesce(_ids, '{}')) and q.status <> 'draft'
     and exists (select 1 from public.circle_members m where m.circle_id = q.circle_id and m.status = 'active'
                  and (m.student_id = (select auth.uid()) or private.is_parent_of(m.student_id)));
$$;

-- ================================================================= Study Circle settings check
create or replace function public.validate_circle(_circle uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare c public.study_circles; err jsonb := '[]'; warn jsonb := '[]'; n int; pend int;
begin
  select * into c from public.study_circles where id = _circle and tutor_id = (select auth.uid());
  if not found then raise exception 'Study Circle not found.'; end if;
  if btrim(c.name) = '' then err := err || '["Give the circle a name."]'; end if;
  if btrim(c.subject) = '' then warn := warn || '["Add a subject so parents know what the circle is for."]'; end if;
  select count(*) filter (where status = 'active'), count(*) filter (where status not in ('active', 'declined', 'removed')) into n, pend from public.circle_members where circle_id = _circle;
  if n = 0 then warn := warn || '["No active students yet."]'; end if;
  if pend > 0 then warn := warn || jsonb_build_array(pend || ' student(s) are waiting for a parent''s approval.'); end if;
  if c.meeting_id is null then warn := warn || '["The circle has no meeting room yet."]'; end if;
  return jsonb_build_object('errors', err, 'warnings', warn, 'members', n, 'pending', pend);
end $$;

-- ================================================================= onboarding
alter table public.profiles add column if not exists onboarding jsonb not null default '{}'::jsonb;
create or replace function public.set_onboarding(_key text, _done boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  if _key !~ '^[a-z_]{2,30}$' then raise exception 'Bad key.'; end if;
  update public.profiles set onboarding = onboarding || jsonb_build_object(_key, coalesce(_done, true)) where id = (select auth.uid());
end $$;

-- ================================================================= permissions and jobs
revoke all on private.file_scans from public, anon, authenticated;
revoke execute on function private.file_ok(text, text) from public, anon;
grant execute on function private.file_ok(text, text) to authenticated;
revoke execute on function private.assignment_visible(public.assignments, uuid) from public, anon;
grant execute on function private.assignment_visible(public.assignments, uuid) to authenticated;
revoke execute on function private.announce(uuid), private.publishing_jobs() from public, anon, authenticated;
revoke execute on function public.record_file_scan(text, jsonb) from public, authenticated;
grant execute on function public.record_file_scan(text, jsonb) to anon;
do $$
declare f text;
begin
  foreach f in array array['file_status(text, text[])', 'update_meeting_settings(uuid, boolean, text, text)', 'meeting_waiting(text)',
    'admit_to_meeting(text, uuid, boolean)', 'reset_waiting_room(uuid)', 'give_recording_consent(text, boolean)',
    'save_assignment(uuid, text, text, text, timestamp with time zone, uuid, uuid)', 'attach_assignment_file(uuid, text, text, bigint)',
    'remove_assignment_file(uuid)', 'validate_assignment(uuid)', 'publish_assignment(uuid)', 'save_announcement(uuid, uuid, text, text)',
    'validate_announcement(uuid, timestamp with time zone)', 'publish_announcement(uuid, timestamp with time zone)', 'delete_announcement(uuid)',
    'set_quiz_kind(uuid, text)', 'validate_quiz(uuid)', 'quiz_kinds(uuid[])', 'validate_circle(uuid)', 'set_onboarding(text, boolean)'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;
grant select on public.assignment_files, public.announcements, public.meeting_admissions, public.recording_consents to authenticated;

select cron.schedule('ssc-publishing-jobs', '* * * * *', 'select private.publishing_jobs()');
