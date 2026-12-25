-- 0018 Live PDF sharing and interactive blackboard.
-- * teach_sessions: a tutor shares a PDF from their library live in a Study Circle meeting.
--   Only that circle's active students, and their verified parents (as observers), can open the PDF,
--   and only while the session is live (at most 12 hours).
-- * teach_grants: in collaborative mode the tutor lets chosen students write; every grant and revoke is audited.
-- * teach_notes: annotations and blackboard pages saved separately from the original PDF. Private to the
--   tutor until they share approved notes with a circle.
-- * private.can_read_material(): one place that decides who may read a file in the private "materials"
--   bucket (owner, assignment, published lesson, live session, shared notes). The storage policy calls it.
-- Additive only: no existing data is changed.

create table if not exists public.teach_notes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  resource_id uuid references public.studio_resources (id) on delete set null,
  lesson_id uuid references public.studio_lessons (id) on delete set null,
  title text not null default 'Teaching notes' check (char_length(title) between 1 and 160),
  file_path text check (file_path is null or char_length(file_path) <= 500),
  file_name text check (file_name is null or char_length(file_name) <= 200),
  pages jsonb not null default '{}'::jsonb check (jsonb_typeof(pages) = 'object'),
  boards jsonb not null default '[]'::jsonb check (jsonb_typeof(boards) = 'array'),
  contributors jsonb not null default '{}'::jsonb check (jsonb_typeof(contributors) = 'object'),
  shared_circle uuid references public.study_circles (id) on delete set null,
  shared_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint teach_notes_size check (pg_column_size(pages) + pg_column_size(boards) + pg_column_size(contributors) < 4000000)
);
create index if not exists teach_notes_owner on public.teach_notes (owner_id, updated_at desc);
create index if not exists teach_notes_shared on public.teach_notes (shared_circle) where shared_circle is not null;

create table if not exists public.teach_sessions (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  resource_id uuid references public.studio_resources (id) on delete set null,
  notes_id uuid references public.teach_notes (id) on delete set null,
  title text not null check (char_length(title) between 1 and 160),
  file_path text check (file_path is null or char_length(file_path) <= 500),
  file_name text check (file_name is null or char_length(file_name) <= 200),
  mode text not null default 'tutor' check (mode in ('tutor', 'collab')),
  status text not null default 'live' check (status in ('live', 'ended')),
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index if not exists teach_sessions_one_live on public.teach_sessions (meeting_id) where status = 'live';
create index if not exists teach_sessions_file on public.teach_sessions (file_path) where status = 'live';

create table if not exists public.teach_grants (
  session_id uuid not null references public.teach_sessions (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  granted_by uuid not null references public.profiles (id) on delete cascade,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (session_id, user_id)
);

alter table public.teach_notes enable row level security;
alter table public.teach_sessions enable row level security;
alter table public.teach_grants enable row level security;
revoke insert, update, delete on public.teach_notes, public.teach_sessions, public.teach_grants from anon, authenticated;
grant select on public.teach_notes, public.teach_sessions, public.teach_grants to authenticated;

-- ---------------------------------------------------------------- who is who
create or replace function private.teach_member(_circle uuid, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.circle_members m where m.circle_id = _circle and m.student_id = _uid and m.status = 'active')
$$;
create or replace function private.teach_parent(_circle uuid, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.circle_members m join public.parent_links l on l.student_id = m.student_id
                  where m.circle_id = _circle and m.status = 'active' and l.parent_id = _uid)
$$;
create or replace function private.teach_live(_s public.teach_sessions)
returns boolean language sql stable set search_path = '' as $$
  select _s.status = 'live' and _s.started_at > now() - interval '12 hours'
$$;
create or replace function private.teach_session_visible(_s public.teach_sessions, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _s.tutor_id = _uid or (private.teach_live(_s) and (private.teach_member(_s.circle_id, _uid) or private.teach_parent(_s.circle_id, _uid)))
$$;
create or replace function private.teach_notes_visible(_n public.teach_notes, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _n.owner_id = _uid or (_n.shared_circle is not null and (private.teach_member(_n.shared_circle, _uid) or private.teach_parent(_n.shared_circle, _uid)))
$$;
revoke execute on function private.teach_member(uuid, uuid), private.teach_parent(uuid, uuid), private.teach_live(public.teach_sessions),
  private.teach_session_visible(public.teach_sessions, uuid), private.teach_notes_visible(public.teach_notes, uuid) from public, anon;
grant execute on function private.teach_member(uuid, uuid), private.teach_parent(uuid, uuid), private.teach_live(public.teach_sessions),
  private.teach_session_visible(public.teach_sessions, uuid), private.teach_notes_visible(public.teach_notes, uuid) to authenticated;

drop policy if exists "teach sessions: tutor, circle and parents while live" on public.teach_sessions;
create policy "teach sessions: tutor, circle and parents while live" on public.teach_sessions for select to authenticated
  using (private.teach_session_visible(teach_sessions, (select auth.uid())));
drop policy if exists "teach notes: owner or shared circle" on public.teach_notes;
create policy "teach notes: owner or shared circle" on public.teach_notes for select to authenticated
  using (private.teach_notes_visible(teach_notes, (select auth.uid())));
drop policy if exists "teach grants: tutor or the student" on public.teach_grants;
create policy "teach grants: tutor or the student" on public.teach_grants for select to authenticated
  using (user_id = (select auth.uid()) or exists (select 1 from public.teach_sessions s where s.id = session_id and s.tutor_id = (select auth.uid())));

-- ---------------------------------------------------------------- files: one rule for the materials bucket
create or replace function private.can_read_material(_name text, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _uid is not null and (
    split_part(_name, '/', 1) = _uid::text
    or (private.file_ok('materials', _name) and (
         exists (select 1 from public.assignment_files f join public.assignments a on a.id = f.assignment_id
                  where f.file_path = _name and private.assignment_visible(a, _uid))
      or exists (select 1 from public.studio_publication_resources r join public.studio_publications p on p.id = r.publication_id
                  where r.path = _name and private.studio_pub_visible(p, _uid))
      or exists (select 1 from public.teach_sessions s where s.file_path = _name and private.teach_live(s)
                  and (private.teach_member(s.circle_id, _uid) or private.teach_parent(s.circle_id, _uid)))
      or exists (select 1 from public.teach_notes n where n.file_path = _name and n.shared_circle is not null
                  and (private.teach_member(n.shared_circle, _uid) or private.teach_parent(n.shared_circle, _uid)))))
  )
$$;
revoke execute on function private.can_read_material(text, uuid) from public, anon;
grant execute on function private.can_read_material(text, uuid) to authenticated;

-- ---------------------------------------------------------------- notes
-- Coarse checks on saved annotations: they're drawn on a canvas (never as HTML), so the limits are about size.
create or replace function private.teach_strokes_ok(_s jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(_s) = 'array' and jsonb_array_length(_s) <= 5000
    and not exists (select 1 from jsonb_array_elements(_s) e
                    where jsonb_typeof(e) <> 'object' or char_length(coalesce(e ->> 'text', '')) > 300 or char_length(coalesce(e ->> 'tex', '')) > 300
                       or char_length(coalesce(e ->> 'id', '')) > 40 or (e ? 'points' and jsonb_array_length(e -> 'points') > 4000))
$$;
create or replace function public.teach_save_notes(_id uuid, _patch jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); n public.teach_notes; r public.studio_resources; k text; v jsonb; total int := 0;
begin
  if uid is null or not public.has_role('tutor') then raise exception 'Only professional tutors can save teaching notes.' using errcode = '42501'; end if;
  if jsonb_typeof(_patch) <> 'object' then raise exception 'Nothing to save.'; end if;
  for k in select jsonb_object_keys(_patch) loop
    if k not in ('title', 'pages', 'boards', 'contributors', 'resource_id', 'lesson_id') then raise exception 'Unknown field: %', k; end if;
  end loop;
  if _patch ? 'pages' then
    if jsonb_typeof(_patch -> 'pages') <> 'object' then raise exception 'Bad pages.'; end if;
    for k, v in select * from jsonb_each(_patch -> 'pages') loop
      if k !~ '^[0-9]{1,4}$' or not private.teach_strokes_ok(v) then raise exception 'Page % has notes that are too big or not valid.', k; end if;
      total := total + jsonb_array_length(v);
    end loop;
  end if;
  if _patch ? 'boards' then
    if jsonb_typeof(_patch -> 'boards') <> 'array' or jsonb_array_length(_patch -> 'boards') > 50 then raise exception 'Up to 50 blackboard pages.'; end if;
    for v in select * from jsonb_array_elements(_patch -> 'boards') loop
      if jsonb_typeof(v) <> 'object' or char_length(coalesce(v ->> 'id', '')) not between 1 and 40 or char_length(coalesce(v ->> 'title', '')) > 80
         or not private.teach_strokes_ok(coalesce(v -> 'strokes', '[]'::jsonb)) then raise exception 'A blackboard page is too big or not valid.'; end if;
      total := total + jsonb_array_length(coalesce(v -> 'strokes', '[]'::jsonb));
    end loop;
  end if;
  if total > 40000 then raise exception 'These notes are too big to save. Clear some pages first.'; end if;
  if _patch ? 'contributors' and (jsonb_typeof(_patch -> 'contributors') <> 'object' or (select count(*) from jsonb_object_keys(_patch -> 'contributors')) > 200
     or exists (select 1 from jsonb_each(_patch -> 'contributors') c where jsonb_typeof(c.value) <> 'string' or char_length(c.value #>> '{}') > 60 or char_length(c.key) > 60)) then
    raise exception 'Bad contributor list.';
  end if;
  if _id is null then
    insert into public.teach_notes (owner_id, title) values (uid, coalesce(nullif(left(btrim(_patch ->> 'title'), 160), ''), 'Teaching notes')) returning * into n;
  else
    select * into n from public.teach_notes where id = _id and owner_id = uid for update;
    if not found then raise exception 'Notes not found.' using errcode = '42501'; end if;
  end if;
  if _patch ? 'resource_id' and nullif(_patch ->> 'resource_id', '') is not null then
    select * into r from public.studio_resources where id = (_patch ->> 'resource_id')::uuid and owner_id = uid and kind = 'pdf';
    if not found then raise exception 'Choose one of your own PDFs.' using errcode = '42501'; end if;
  end if;
  if _patch ? 'lesson_id' and nullif(_patch ->> 'lesson_id', '') is not null
     and not exists (select 1 from public.studio_lessons where id = (_patch ->> 'lesson_id')::uuid and tutor_id = uid) then
    raise exception 'Choose one of your own lessons.' using errcode = '42501';
  end if;
  update public.teach_notes set
    title = case when _patch ? 'title' then coalesce(nullif(left(btrim(_patch ->> 'title'), 160), ''), title) else title end,
    pages = case when _patch ? 'pages' then _patch -> 'pages' else pages end,
    boards = case when _patch ? 'boards' then _patch -> 'boards' else boards end,
    contributors = case when _patch ? 'contributors' then _patch -> 'contributors' else contributors end,
    resource_id = case when _patch ? 'resource_id' then r.id else resource_id end,
    file_path = case when _patch ? 'resource_id' then r.path else file_path end,
    file_name = case when _patch ? 'resource_id' then r.name else file_name end,
    lesson_id = case when _patch ? 'lesson_id' then nullif(_patch ->> 'lesson_id', '')::uuid else lesson_id end,
    updated_at = now()
  where id = n.id returning * into n;
  return jsonb_build_object('id', n.id, 'updated_at', n.updated_at);
end $$;

create or replace function public.teach_delete_notes(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.teach_notes where id = _id and owner_id = (select auth.uid());
  if not found then raise exception 'Notes not found.' using errcode = '42501'; end if;
end $$;

-- Share approved notes with a circle (students and their parents can open them), or stop sharing.
create or replace function public.teach_share_notes(_id uuid, _circle uuid, _share boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); n public.teach_notes; c public.study_circles; r record;
begin
  select * into n from public.teach_notes where id = _id and owner_id = uid for update;
  if not found then raise exception 'Notes not found.' using errcode = '42501'; end if;
  if not coalesce(_share, false) then
    update public.teach_notes set shared_circle = null, shared_at = null where id = _id;
    perform public.audit('teach.notes_unshare', _id, jsonb_build_object('circle', n.shared_circle));
    return;
  end if;
  select * into c from public.study_circles where id = _circle and tutor_id = uid;
  if not found then raise exception 'You can only share notes with your own Study Circles.' using errcode = '42501'; end if;
  if n.file_path is not null and not private.file_ok('materials', n.file_path) then raise exception 'The PDF for these notes hasn''t passed the malware check.'; end if;
  update public.teach_notes set shared_circle = _circle, shared_at = now() where id = _id;
  perform public.audit('teach.notes_share', _id, jsonb_build_object('circle', _circle));
  for r in select m.student_id from public.circle_members m where m.circle_id = _circle and m.status = 'active' loop
    perform private.notify(r.student_id, 'lesson', 'New teaching notes: ' || left(n.title, 80), 'From ' || private.first_name(uid) || '.', '#student/learn', null, 'tn:' || _id || ':' || _circle);
    perform private.notify_parents(r.student_id, 'lesson', private.first_name(r.student_id) || ' has new teaching notes', '“' || left(n.title, 80) || '”.', '#parent/learn', 'tn:' || _id || ':' || _circle);
  end loop;
end $$;

-- Shared notes for students (their circles) and parents (their children's circles).
create or replace function public.teach_my_notes()
returns table (id uuid, title text, file_name text, tutor text, circle text, shared_at timestamptz, child_id uuid, child text, pages int, boards int)
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  who as (
    select me.uid as student, null::uuid as child from me
    union select l.student_id, l.student_id from public.parent_links l, me where l.parent_id = me.uid
  )
  select n.id, n.title, n.file_name, private.first_name(n.owner_id), c.name, n.shared_at, w.child,
         case when w.child is null then null else private.first_name(w.child) end,
         (select count(*) from jsonb_object_keys(n.pages))::int, jsonb_array_length(n.boards)
  from public.teach_notes n
  join public.study_circles c on c.id = n.shared_circle
  join public.circle_members m on m.circle_id = c.id and m.status = 'active'
  join who w on w.student = m.student_id
  order by n.shared_at desc
  limit 200
$$;

-- ---------------------------------------------------------------- live sessions
-- Start sharing in the circle's own meeting room, or in another meeting the tutor hosts.
create or replace function public.teach_start(_circle uuid, _resource uuid, _notes uuid default null, _meeting_code text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); c public.study_circles; m public.meetings; r public.studio_resources; n public.teach_notes; s public.teach_sessions;
begin
  if uid is null or not public.has_role('tutor') then raise exception 'Only professional tutors can share live.' using errcode = '42501'; end if;
  select * into c from public.study_circles where id = _circle and tutor_id = uid;
  if not found then raise exception 'You can only share with your own Study Circles.' using errcode = '42501'; end if;
  if _meeting_code is null or _meeting_code = '' then
    select * into m from public.meetings where id = c.meeting_id;
  else
    select * into m from public.meetings where code = _meeting_code and host_id = uid;
  end if;
  if m.id is null then raise exception 'Choose a meeting that you host.' using errcode = '42501'; end if;
  if _resource is not null then
    select * into r from public.studio_resources where id = _resource and owner_id = uid and kind = 'pdf';
    if not found then raise exception 'Choose one of your own PDFs.' using errcode = '42501'; end if;
    if not private.file_ok('materials', r.path) then raise exception 'This PDF hasn''t passed the malware check yet.'; end if;
  end if;
  if _notes is not null then
    select * into n from public.teach_notes where id = _notes and owner_id = uid;
    if not found then raise exception 'Notes not found.' using errcode = '42501'; end if;
  end if;
  update public.teach_sessions set status = 'ended', ended_at = now() where meeting_id = m.id and status = 'live';
  insert into public.teach_sessions (tutor_id, circle_id, meeting_id, resource_id, notes_id, title, file_path, file_name)
  values (uid, c.id, m.id, r.id, n.id, left(coalesce(r.name, n.title, 'Blackboard'), 160), r.path, r.name) returning * into s;
  perform public.audit('teach.start', s.id, jsonb_build_object('circle', c.id, 'meeting', m.id, 'file', r.name));
  return jsonb_build_object('session', s.id, 'code', m.code);
end $$;

-- What a participant of a meeting gets: the live session there, if they may see it. Never the file for
-- someone outside the circle (the storage rule refuses them too).
create or replace function public.teach_session_for(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.teach_sessions; host boolean; parent boolean;
begin
  if uid is null then return null; end if;
  select t.* into s from public.teach_sessions t join public.meetings m on m.id = t.meeting_id
   where m.code = p_code and t.status = 'live' order by t.started_at desc limit 1;
  if not found or not private.teach_live(s) then return null; end if;
  host := s.tutor_id = uid;
  parent := not host and not private.teach_member(s.circle_id, uid) and private.teach_parent(s.circle_id, uid);
  if not host and not parent and not private.teach_member(s.circle_id, uid) then return null; end if;
  return jsonb_build_object('id', s.id, 'title', s.title, 'file_path', s.file_path, 'file_name', s.file_name, 'mode', s.mode,
    'tutor', private.first_name(s.tutor_id), 'host', host, 'observer', parent, 'notes_id', case when host then s.notes_id end,
    'resource_id', case when host then s.resource_id end,
    'members', case when host then (select coalesce(jsonb_agg(m.student_id), '[]'::jsonb) from public.circle_members m where m.circle_id = s.circle_id and m.status = 'active') end,
    'can_write', host or (s.mode = 'collab' and exists (select 1 from public.teach_grants g where g.session_id = s.id and g.user_id = uid and g.revoked_at is null)));
end $$;

create or replace function public.teach_set_mode(_session uuid, _mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.teach_sessions;
begin
  select * into s from public.teach_sessions where id = _session and tutor_id = (select auth.uid()) for update;
  if not found or not private.teach_live(s) then raise exception 'Live session not found.' using errcode = '42501'; end if;
  if _mode not in ('tutor', 'collab') then raise exception 'Unknown mode.'; end if;
  update public.teach_sessions set mode = _mode where id = _session;
  if _mode = 'tutor' then update public.teach_grants set revoked_at = now() where session_id = _session and revoked_at is null; end if;
  perform public.audit('teach.mode', _session, jsonb_build_object('mode', _mode));
end $$;

-- Let a student write on the board, or take it back. Only active members of the circle; never parents.
create or replace function public.teach_grant(_session uuid, _user uuid, _allow boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.teach_sessions;
begin
  select * into s from public.teach_sessions where id = _session and tutor_id = uid;
  if not found or not private.teach_live(s) then raise exception 'Live session not found.' using errcode = '42501'; end if;
  if coalesce(_allow, false) then
    if s.mode <> 'collab' then raise exception 'Switch to collaborative mode first.'; end if;
    if not private.teach_member(s.circle_id, _user) then raise exception 'Only students in this Study Circle can write on the board.' using errcode = '42501'; end if;
    insert into public.teach_grants (session_id, user_id, granted_by) values (_session, _user, uid)
      on conflict (session_id, user_id) do update set granted_at = now(), granted_by = uid, revoked_at = null;
    perform public.audit('teach.grant', _session, jsonb_build_object('student', _user));
  else
    update public.teach_grants set revoked_at = now() where session_id = _session and user_id = _user and revoked_at is null;
    perform public.audit('teach.revoke', _session, jsonb_build_object('student', _user));
  end if;
end $$;

create or replace function public.teach_end(_session uuid, _notes uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if _notes is not null and not exists (select 1 from public.teach_notes where id = _notes and owner_id = uid) then raise exception 'Notes not found.' using errcode = '42501'; end if;
  update public.teach_sessions set status = 'ended', ended_at = now(), notes_id = coalesce(_notes, notes_id) where id = _session and tutor_id = uid and status = 'live';
  if not found then return; end if;
  update public.teach_grants set revoked_at = now() where session_id = _session and revoked_at is null;
  perform public.audit('teach.end', _session, '{}'::jsonb);
end $$;

revoke execute on function public.teach_save_notes(uuid, jsonb), public.teach_delete_notes(uuid), public.teach_share_notes(uuid, uuid, boolean), public.teach_my_notes(),
  public.teach_start(uuid, uuid, uuid, text), public.teach_session_for(text), public.teach_set_mode(uuid, text), public.teach_grant(uuid, uuid, boolean),
  public.teach_end(uuid, uuid), private.teach_strokes_ok(jsonb) from public, anon;
grant execute on function public.teach_save_notes(uuid, jsonb), public.teach_delete_notes(uuid), public.teach_share_notes(uuid, uuid, boolean), public.teach_my_notes(),
  public.teach_start(uuid, uuid, uuid, text), public.teach_session_for(text), public.teach_set_mode(uuid, text), public.teach_grant(uuid, uuid, boolean),
  public.teach_end(uuid, uuid) to authenticated;
grant execute on function private.teach_strokes_ok(jsonb) to authenticated;

-- Storage: the materials read policy now calls private.can_read_material (applied as migration live_pdf_storage).
drop policy if exists "materials: owner or assigned reads" on storage.objects;
create policy "materials: owner or assigned reads" on storage.objects for select to authenticated
  using (bucket_id = 'materials' and private.can_read_material(objects.name, (select auth.uid())));
