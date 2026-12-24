-- 0016 Teaching Studio: private lesson drafts with versions, a resource library, presentations and saved
-- whiteboards, publishing lessons to Study Circles (all or chosen students, scheduled, with availability dates),
-- student answers checked on the server (answer keys never leave it), progress for tutors and parents.
-- Everything is private to the tutor until published. Additive only: no existing data changes.

-- ================================================================= lessons
create table if not exists public.studio_lessons (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null default 'Untitled lesson' check (char_length(title) between 1 and 160),
  subject text not null default '' check (char_length(subject) <= 80),
  grade text not null default '' check (grade in ('', 'k', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', 'college', 'adult')),
  language text not null default 'en' check (language ~ '^[a-z]{2,3}$'),
  duration_min int check (duration_min between 5 and 480),
  objectives jsonb not null default '[]'::jsonb check (jsonb_typeof(objectives) = 'array' and jsonb_array_length(objectives) <= 20),
  summary text not null default '' check (char_length(summary) <= 4000),
  content jsonb not null default '{"sections": []}'::jsonb check (jsonb_typeof(content) = 'object'),
  translations jsonb not null default '{}'::jsonb check (jsonb_typeof(translations) = 'object'),
  rev int not null default 1,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint studio_lessons_size check (octet_length(content::text) <= 600000 and octet_length(translations::text) <= 1500000)
);
create index if not exists studio_lessons_tutor on public.studio_lessons (tutor_id, updated_at desc);
alter table public.studio_lessons enable row level security;
-- Drafts are the tutor's alone: no one else (students, parents, administrators) reads this table.
drop policy if exists "studio lessons: owner reads" on public.studio_lessons;
create policy "studio lessons: owner reads" on public.studio_lessons for select to authenticated using (tutor_id = (select auth.uid()));
drop policy if exists "studio lessons: tutor creates own" on public.studio_lessons;
create policy "studio lessons: tutor creates own" on public.studio_lessons for insert to authenticated
  with check (tutor_id = (select auth.uid()) and public.has_role('tutor'));
drop policy if exists "studio lessons: owner deletes" on public.studio_lessons;
create policy "studio lessons: owner deletes" on public.studio_lessons for delete to authenticated using (tutor_id = (select auth.uid()));
revoke update on public.studio_lessons from authenticated, anon; -- saved through studio_save_lesson (checks, versions)
grant select, insert, delete on public.studio_lessons to authenticated;

create table if not exists public.studio_lesson_versions (
  id bigint generated always as identity primary key,
  lesson_id uuid not null references public.studio_lessons (id) on delete cascade,
  version int not null,
  kind text not null check (kind in ('auto', 'manual', 'publish', 'restore', 'ai')),
  title text not null,
  data jsonb not null,
  saved_at timestamptz not null default now(),
  unique (lesson_id, version)
);
alter table public.studio_lesson_versions enable row level security;
drop policy if exists "studio versions: owner reads" on public.studio_lesson_versions;
create policy "studio versions: owner reads" on public.studio_lesson_versions for select to authenticated
  using (exists (select 1 from public.studio_lessons l where l.id = lesson_id and l.tutor_id = (select auth.uid())));
revoke insert, update, delete on public.studio_lesson_versions from authenticated, anon;

-- Text that a browser would run is refused, as a second line of defence (pages also sanitise on display).
create or replace function private.studio_unsafe(_j jsonb) returns boolean language sql immutable set search_path = '' as $$
  select _j::text ~* '<\s*/?\s*(script|iframe|object|embed|style|link|meta|form|svg|math\s+xlink)|javascript\s*:|vbscript\s*:|data\s*:\s*text/html|\son[a-z]+\s*=';
$$;

-- Save a draft. _rev is the revision the editor loaded: an older one means another tab changed it.
-- A version is kept when asked (_kind manual/ai/restore) or when the last one is more than 10 minutes old.
create or replace function public.studio_save_lesson(_id uuid, _patch jsonb, _rev int, _kind text default 'auto')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l public.studio_lessons; k text; last_at timestamptz; v int; nsec int; nblk int;
begin
  select * into l from public.studio_lessons where id = _id and tutor_id = (select auth.uid()) for update;
  if not found then raise exception 'Lesson not found.' using errcode = '42501'; end if;
  if l.rev <> _rev then raise exception 'This lesson was changed in another window. Reload to get the latest version.' using errcode = '40001'; end if;
  if _kind not in ('auto', 'manual', 'ai', 'restore', 'publish') then raise exception 'Bad save.'; end if;
  for k in select jsonb_object_keys(_patch) loop
    if k not in ('title', 'subject', 'grade', 'language', 'duration_min', 'objectives', 'summary', 'content', 'translations') then raise exception 'Unknown field: %', k; end if;
  end loop;
  if private.studio_unsafe(_patch) then raise exception 'Some content looks like code that could run in a browser (for example a script). Remove it and save again.'; end if;
  if _patch ? 'content' then
    if jsonb_typeof(_patch -> 'content' -> 'sections') <> 'array' then raise exception 'Bad lesson content.'; end if;
    nsec := jsonb_array_length(_patch -> 'content' -> 'sections');
    select coalesce(sum(jsonb_array_length(coalesce(s -> 'blocks', '[]'))), 0) into nblk from jsonb_array_elements(_patch -> 'content' -> 'sections') s;
    if nsec > 40 or nblk > 400 then raise exception 'A lesson can have up to 40 sections and 400 blocks. Split it into two lessons.'; end if;
  end if;
  update public.studio_lessons set
    title = case when _patch ? 'title' then coalesce(nullif(btrim(_patch ->> 'title'), ''), 'Untitled lesson') else title end,
    subject = case when _patch ? 'subject' then btrim(_patch ->> 'subject') else subject end,
    grade = case when _patch ? 'grade' then _patch ->> 'grade' else grade end,
    language = case when _patch ? 'language' then _patch ->> 'language' else language end,
    duration_min = case when _patch ? 'duration_min' then nullif(_patch ->> 'duration_min', '')::int else duration_min end,
    objectives = case when _patch ? 'objectives' then _patch -> 'objectives' else objectives end,
    summary = case when _patch ? 'summary' then _patch ->> 'summary' else summary end,
    content = case when _patch ? 'content' then _patch -> 'content' else content end,
    translations = case when _patch ? 'translations' then _patch -> 'translations' else translations end,
    rev = rev + 1, updated_at = now()
  where id = _id returning * into l;
  select max(saved_at), coalesce(max(version), 0) into last_at, v from public.studio_lesson_versions where lesson_id = _id;
  if _kind <> 'auto' or last_at is null or last_at < now() - interval '10 minutes' then
    insert into public.studio_lesson_versions (lesson_id, version, kind, title, data)
    values (_id, v + 1, _kind, l.title, jsonb_build_object('title', l.title, 'subject', l.subject, 'grade', l.grade, 'language', l.language,
      'duration_min', l.duration_min, 'objectives', l.objectives, 'summary', l.summary, 'content', l.content, 'translations', l.translations));
    v := v + 1;
    -- keep the latest 60 versions
    delete from public.studio_lesson_versions where lesson_id = _id and version <= v - 60;
  end if;
  return jsonb_build_object('rev', l.rev, 'saved_at', l.updated_at, 'version', v);
end $$;
revoke execute on function public.studio_save_lesson(uuid, jsonb, int, text) from public, anon;
grant execute on function public.studio_save_lesson(uuid, jsonb, int, text) to authenticated;

create or replace function public.studio_restore_version(_id uuid, _version int, _rev int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare d jsonb;
begin
  select v.data into d from public.studio_lesson_versions v join public.studio_lessons l on l.id = v.lesson_id
   where v.lesson_id = _id and v.version = _version and l.tutor_id = (select auth.uid());
  if d is null then raise exception 'Version not found.' using errcode = '42501'; end if;
  return public.studio_save_lesson(_id, d, _rev, 'restore');
end $$;
revoke execute on function public.studio_restore_version(uuid, int, int) from public, anon;
grant execute on function public.studio_restore_version(uuid, int, int) to authenticated;

create or replace function public.studio_duplicate_lesson(_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare l public.studio_lessons; nid uuid;
begin
  select * into l from public.studio_lessons where id = _id and tutor_id = (select auth.uid());
  if not found then raise exception 'Lesson not found.' using errcode = '42501'; end if;
  insert into public.studio_lessons (tutor_id, title, subject, grade, language, duration_min, objectives, summary, content, translations)
  values (l.tutor_id, left('Copy of ' || l.title, 160), l.subject, l.grade, l.language, l.duration_min, l.objectives, l.summary, l.content, l.translations)
  returning id into nid;
  return nid;
end $$;
revoke execute on function public.studio_duplicate_lesson(uuid) from public, anon;
grant execute on function public.studio_duplicate_lesson(uuid) to authenticated;

-- ================================================================= resource library
create table if not exists public.studio_folders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  parent_id uuid references public.studio_folders (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.studio_folders enable row level security;
drop policy if exists "studio folders: owner" on public.studio_folders;
create policy "studio folders: owner" on public.studio_folders for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()) and public.has_role('tutor'));
grant select, insert, update, delete on public.studio_folders to authenticated;

create table if not exists public.studio_resources (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  folder_id uuid references public.studio_folders (id) on delete set null,
  name text not null check (char_length(btrim(name)) between 1 and 200),
  kind text not null check (kind in ('pdf', 'docx', 'pptx', 'xlsx', 'image', 'video', 'text', 'link')),
  path text unique check (path is null or (char_length(path) <= 300 and path !~ '\.\.')),
  url text check (url is null or (url ~ '^https://[^\s<>"]{3,500}$')),
  size bigint check (size is null or size between 0 and 60000000),
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  description text not null default '' check (char_length(description) <= 1000),
  created_at timestamptz not null default now(),
  check ((kind = 'link') = (url is not null)),
  check (kind = 'link' or path is not null)
);
create index if not exists studio_resources_owner on public.studio_resources (owner_id, created_at desc);
alter table public.studio_resources enable row level security;
drop policy if exists "studio resources: owner" on public.studio_resources;
create policy "studio resources: owner" on public.studio_resources for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and public.has_role('tutor')
              and (path is null or (split_part(path, '/', 1) = (select auth.uid())::text and split_part(path, '/', 2) = 'studio'))
              and (folder_id is null or exists (select 1 from public.studio_folders f where f.id = folder_id and f.owner_id = (select auth.uid())))
              and not exists (select 1 from unnest(tags) t where char_length(t) > 30 or t ~ '[<>]'));
grant select, insert, update, delete on public.studio_resources to authenticated;

-- Videos up to 50 MB in the private materials area (the server checks real file types and sizes).
update storage.buckets set file_size_limit = 52428800,
  allowed_mime_types = (select array_agg(distinct m) from unnest(coalesce(allowed_mime_types, '{}') || array['video/mp4', 'video/webm']) m)
 where id = 'materials';

-- ================================================================= presentations and saved whiteboards
create table if not exists public.studio_presentations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  lesson_id uuid references public.studio_lessons (id) on delete set null,
  title text not null default 'Untitled presentation' check (char_length(title) between 1 and 160),
  slides jsonb not null default '[]'::jsonb check (jsonb_typeof(slides) = 'array' and jsonb_array_length(slides) <= 150),
  updated_at timestamptz not null default now(),
  check (octet_length(slides::text) <= 400000)
);
create table if not exists public.studio_boards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  lesson_id uuid references public.studio_lessons (id) on delete set null,
  title text not null default 'Untitled board' check (char_length(title) between 1 and 160),
  strokes jsonb not null default '[]'::jsonb check (jsonb_typeof(strokes) = 'array'),
  updated_at timestamptz not null default now(),
  check (octet_length(strokes::text) <= 1500000)
);
alter table public.studio_presentations enable row level security;
alter table public.studio_boards enable row level security;
drop policy if exists "studio presentations: owner" on public.studio_presentations;
create policy "studio presentations: owner" on public.studio_presentations for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and public.has_role('tutor') and not private.studio_unsafe(slides)
              and (lesson_id is null or exists (select 1 from public.studio_lessons l where l.id = lesson_id and l.tutor_id = (select auth.uid()))));
drop policy if exists "studio boards: owner" on public.studio_boards;
create policy "studio boards: owner" on public.studio_boards for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and public.has_role('tutor')
              and (lesson_id is null or exists (select 1 from public.studio_lessons l where l.id = lesson_id and l.tutor_id = (select auth.uid()))));
grant select, insert, update, delete on public.studio_presentations, public.studio_boards to authenticated;

-- ================================================================= quizzes and assignments made from a lesson
alter table public.quizzes add column if not exists lesson_id uuid references public.studio_lessons (id) on delete set null;
alter table public.assignments add column if not exists lesson_id uuid references public.studio_lessons (id) on delete set null;
create or replace function public.studio_link(_kind text, _item uuid, _lesson uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if _lesson is not null and not exists (select 1 from public.studio_lessons where id = _lesson and tutor_id = uid) then raise exception 'Lesson not found.' using errcode = '42501'; end if;
  if _kind = 'quiz' then update public.quizzes set lesson_id = _lesson where id = _item and tutor_id = uid;
  elsif _kind = 'assignment' then update public.assignments set lesson_id = _lesson where id = _item and tutor_id = uid;
  else raise exception 'Unknown item.'; end if;
  if not found then raise exception 'Not found.' using errcode = '42501'; end if;
end $$;
revoke execute on function public.studio_link(text, uuid, uuid) from public, anon;
grant execute on function public.studio_link(text, uuid, uuid) to authenticated;

-- ================================================================= publishing
create table if not exists public.studio_publications (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.studio_lessons (id) on delete cascade,
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  audience text not null default 'all' check (audience in ('all', 'selected')),
  student_ids uuid[] not null default '{}' check (cardinality(student_ids) <= 200),
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'unpublished')),
  publish_at timestamptz not null default now(),
  available_from timestamptz,
  available_until timestamptz,
  version int not null default 1,
  title text not null,
  subject text not null default '',
  grade text not null default '',
  language text not null default 'en',
  objectives jsonb not null default '[]'::jsonb,
  summary text not null default '',
  content jsonb not null,           -- what students see: notes removed, answers removed
  translations jsonb not null default '{}'::jsonb,
  notified_version int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (available_until is null or available_from is null or available_until > available_from)
);
create index if not exists studio_pub_circle on public.studio_publications (circle_id);
create index if not exists studio_pub_lesson on public.studio_publications (lesson_id);
create index if not exists studio_pub_release on public.studio_publications (status, publish_at);

-- Answer keys and resource paths stay out of the readable tables.
create table if not exists private.studio_answer_keys (
  publication_id uuid not null references public.studio_publications (id) on delete cascade,
  block_id text not null,
  correct int not null,
  explanation text not null default '',
  primary key (publication_id, block_id)
);
create table if not exists public.studio_publication_resources (
  publication_id uuid not null references public.studio_publications (id) on delete cascade,
  resource_id uuid not null,
  name text not null,
  kind text not null,
  path text,
  url text,
  primary key (publication_id, resource_id)
);

create or replace function private.studio_in_audience(_p public.studio_publications, _student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.circle_members m where m.circle_id = _p.circle_id and m.student_id = _student and m.status = 'active')
     and (_p.audience = 'all' or _student = any (_p.student_ids));
$$;
-- Students in the audience and their parents, while it is released and inside its availability dates.
create or replace function private.studio_pub_visible(_p public.studio_publications, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _p.tutor_id = _uid or (
    _p.status <> 'unpublished' and _p.publish_at <= now()
    and (_p.available_from is null or _p.available_from <= now())
    and (_p.available_until is null or _p.available_until > now())
    and (private.studio_in_audience(_p, _uid)
         or exists (select 1 from public.parent_links l where l.parent_id = _uid and private.studio_in_audience(_p, l.student_id))));
$$;
alter table public.studio_publications enable row level security;
drop policy if exists "studio publications: tutor, audience and their parents" on public.studio_publications;
create policy "studio publications: tutor, audience and their parents" on public.studio_publications for select to authenticated
  using (private.studio_pub_visible(studio_publications, (select auth.uid())));
revoke insert, update, delete on public.studio_publications from authenticated, anon;
grant select on public.studio_publications to authenticated;
alter table public.studio_publication_resources enable row level security;
drop policy if exists "studio publication resources: same readers" on public.studio_publication_resources;
create policy "studio publication resources: same readers" on public.studio_publication_resources for select to authenticated
  using (exists (select 1 from public.studio_publications p where p.id = publication_id and private.studio_pub_visible(p, (select auth.uid()))));
revoke insert, update, delete on public.studio_publication_resources from authenticated, anon;
grant select on public.studio_publication_resources to authenticated;

-- Students and parents open published files once scanned clean (same rule as assignment files).
drop policy if exists "materials: owner or assigned reads" on storage.objects;
-- objects.name is qualified: studio_publication_resources has its own "name" column (the display name).
create policy "materials: owner or assigned reads" on storage.objects for select to authenticated
  using (bucket_id = 'materials' and (
    (storage.foldername(objects.name))[1] = (select auth.uid())::text
    or (private.file_ok(objects.bucket_id, objects.name) and (
         exists (select 1 from public.assignment_files f join public.assignments a on a.id = f.assignment_id
                  where f.file_path = objects.name and private.assignment_visible(a, (select auth.uid())))
         or exists (select 1 from public.studio_publication_resources r join public.studio_publications p on p.id = r.publication_id
                     where r.path = objects.name and private.studio_pub_visible(p, (select auth.uid())))))));

-- What students see: tutor notes removed, answers and explanations removed, review flags removed.
create or replace function private.studio_public_content(_c jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('sections', coalesce((
    select jsonb_agg(jsonb_build_object('id', s ->> 'id', 'title', coalesce(s ->> 'title', ''), 'blocks', coalesce((
      select jsonb_agg(b - 'correct' - 'explanation' - 'ai' - 'reviewed' order by o)
        from jsonb_array_elements(coalesce(s -> 'blocks', '[]')) with ordinality as x(b, o)
       where coalesce(b ->> 'type', '') <> 'note'), '[]'::jsonb)) order by so)
      from jsonb_array_elements(coalesce(_c -> 'sections', '[]')) with ordinality as y(s, so)), '[]'::jsonb));
$$;
create or replace function private.studio_resource_ids(_c jsonb)
returns setof uuid language sql immutable set search_path = '' as $$
  select distinct (b ->> 'resource_id')::uuid
    from jsonb_array_elements(coalesce(_c -> 'sections', '[]')) s, jsonb_array_elements(coalesce(s -> 'blocks', '[]')) b
   where b ->> 'resource_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
$$;

-- Checks before publishing. Errors block publishing; warnings are shown in the preview.
create or replace function public.studio_validate(_lesson uuid, _p jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  l public.studio_lessons; err jsonb := '[]'; warn jsonb := '[]'; s jsonb; b jsonb; sn int := 0; bn int; total int := 0;
  rid uuid; r public.studio_resources; st text; lang text; t jsonb; c public.study_circles; n int; label text; opts int;
begin
  select * into l from public.studio_lessons where id = _lesson and tutor_id = (select auth.uid());
  if not found then raise exception 'Lesson not found.' using errcode = '42501'; end if;
  if btrim(l.title) = '' or l.title = 'Untitled lesson' then err := err || '["Give the lesson a title."]'; end if;
  if jsonb_array_length(coalesce(l.content -> 'sections', '[]')) = 0 then err := err || '["Add at least one section with content."]'; end if;
  if jsonb_array_length(l.objectives) = 0 then warn := warn || '["No learning objectives yet."]'; end if;
  if l.grade = '' then warn := warn || '["No grade level chosen."]'; end if;
  for s in select * from jsonb_array_elements(coalesce(l.content -> 'sections', '[]')) loop
    sn := sn + 1; bn := 0;
    if btrim(coalesce(s ->> 'title', '')) = '' then err := err || jsonb_build_array('Section ' || sn || ' needs a title.'); end if;
    if jsonb_array_length(coalesce(s -> 'blocks', '[]')) = 0 then err := err || jsonb_build_array('Section ' || sn || ' (“' || left(coalesce(s ->> 'title', ''), 40) || '”) is empty.'); end if;
    for b in select * from jsonb_array_elements(coalesce(s -> 'blocks', '[]')) loop
      bn := bn + 1; total := total + 1;
      label := 'Section ' || sn || ', block ' || bn;
      if (b ->> 'ai')::boolean is true and (b ->> 'reviewed')::boolean is not true then
        err := err || jsonb_build_array(label || ' was written by AI and hasn''t been reviewed. Check it and tick “Reviewed”.');
      end if;
      case b ->> 'type'
        when 'question' then
          opts := jsonb_array_length(coalesce(b -> 'options', '[]'));
          if btrim(coalesce(b ->> 'prompt', '')) = '' then err := err || jsonb_build_array(label || ': the question has no wording.'); end if;
          if opts < 2 then err := err || jsonb_build_array(label || ': a question needs at least two answers.'); end if;
          if (b ->> 'correct') is null or (b ->> 'correct') !~ '^\d+$' or (b ->> 'correct')::int >= opts then err := err || jsonb_build_array(label || ': mark the correct answer.'); end if;
          if exists (select 1 from jsonb_array_elements_text(coalesce(b -> 'options', '[]')) o where btrim(o) = '') then err := err || jsonb_build_array(label || ': an answer choice is empty.'); end if;
          if btrim(coalesce(b ->> 'explanation', '')) = '' then warn := warn || jsonb_build_array(label || ': no explanation for the answer.'); end if;
        when 'image' then
          if btrim(coalesce(b ->> 'alt', '')) = '' and coalesce((b ->> 'decorative')::boolean, false) = false then err := err || jsonb_build_array(label || ': describe the image for students who can''t see it (alt text), or mark it decorative.'); end if;
          if b ->> 'resource_id' is null then err := err || jsonb_build_array(label || ': choose an image.'); end if;
        when 'text', 'summary' then if btrim(regexp_replace(coalesce(b ->> 'html', ''), '<[^>]*>', '', 'g')) = '' then err := err || jsonb_build_array(label || ' is empty.'); end if;
        when 'heading' then if btrim(coalesce(b ->> 'text', '')) = '' then err := err || jsonb_build_array(label || ': the heading is empty.'); end if;
        when 'math' then if btrim(coalesce(b ->> 'tex', '')) = '' then err := err || jsonb_build_array(label || ': the equation is empty.'); end if;
        when 'table' then if jsonb_array_length(coalesce(b -> 'rows', '[]')) < 2 then err := err || jsonb_build_array(label || ': a table needs a header row and at least one row.'); end if;
          if btrim(coalesce(b ->> 'caption', '')) = '' then warn := warn || jsonb_build_array(label || ': the table has no caption.'); end if;
        when 'video', 'file' then
          if b ->> 'resource_id' is null and btrim(coalesce(b ->> 'url', '')) = '' then err := err || jsonb_build_array(label || ': choose a file from the library.'); end if;
        when 'objectives' then if jsonb_array_length(coalesce(b -> 'items', '[]')) = 0 then err := err || jsonb_build_array(label || ': the objectives list is empty.'); end if;
        when 'note' then null;
        else err := err || jsonb_build_array(label || ': unknown block type.');
      end case;
    end loop;
  end loop;
  -- Files: must be in the tutor's library and, if malware checks are on, scanned clean.
  for rid in select private.studio_resource_ids(l.content) loop
    select * into r from public.studio_resources where id = rid and owner_id = l.tutor_id;
    if not found then err := err || '["A block uses a file that is no longer in your library."]'; continue; end if;
    if r.path is not null then
      select coalesce((select f.status from storage.objects o join private.file_scans f on f.object_id = o.id where o.bucket_id = 'materials' and o.name = r.path),
                      case when exists (select 1 from storage.objects o where o.bucket_id = 'materials' and o.name = r.path) then 'pending' else 'missing' end) into st;
      if st = 'missing' then err := err || jsonb_build_array('“' || r.name || '” is missing from storage. Upload it again.');
      elsif st in ('infected', 'rejected', 'error') then err := err || jsonb_build_array('“' || r.name || '” was blocked by the malware check.');
      elsif st = 'pending' then
        if private.sec_on('file_scan') then err := err || jsonb_build_array('“' || r.name || '” hasn''t been checked for malware, so students can''t open it.');
        else warn := warn || jsonb_build_array('“' || r.name || '” hasn''t been checked for malware.'); end if;
      end if;
    end if;
  end loop;
  -- Translations: only reviewed ones are published.
  for lang, t in select key, value from jsonb_each(l.translations) loop
    if (t ->> 'reviewed')::boolean is not true then warn := warn || jsonb_build_array('The ' || lang || ' translation hasn''t been reviewed, so it won''t be published.'); end if;
  end loop;
  -- Audience
  if _p is not null then
    select * into c from public.study_circles where id = nullif(_p ->> 'circle_id', '')::uuid and tutor_id = l.tutor_id;
    if not found then err := err || '["Choose one of your Study Circles."]';
    else
      select count(*) into n from public.circle_members m where m.circle_id = c.id and m.status = 'active'
         and (coalesce(_p ->> 'audience', 'all') = 'all' or m.student_id::text in (select jsonb_array_elements_text(coalesce(_p -> 'student_ids', '[]'))));
      if coalesce(_p ->> 'audience', 'all') = 'selected' and jsonb_array_length(coalesce(_p -> 'student_ids', '[]')) = 0 then err := err || '["Choose at least one student."]';
      elsif coalesce(_p ->> 'audience', 'all') = 'selected' and n < jsonb_array_length(coalesce(_p -> 'student_ids', '[]')) then err := err || '["Some chosen students aren''t active members of this circle."]';
      elsif n = 0 then warn := warn || '["This circle has no active students yet."]'; end if;
    end if;
    if nullif(_p ->> 'available_until', '') is not null and nullif(_p ->> 'available_until', '')::timestamptz <= greatest(now(), coalesce(nullif(_p ->> 'available_from', '')::timestamptz, nullif(_p ->> 'publish_at', '')::timestamptz, now())) then
      err := err || '["The end date must be after the start and in the future."]';
    end if;
  end if;
  return jsonb_build_object('errors', err, 'warnings', warn, 'blocks', total);
end $$;
revoke execute on function public.studio_validate(uuid, jsonb) from public, anon;
grant execute on function public.studio_validate(uuid, jsonb) to authenticated;

-- Copies the current draft into a publication: student content, reviewed translations, answer keys, files.
create or replace function private.studio_fill(_pub uuid, _l public.studio_lessons)
returns void language plpgsql security definer set search_path = '' as $$
declare s jsonb; b jsonb; tr jsonb := '{}'; lang text; t jsonb;
begin
  for lang, t in select key, value from jsonb_each(_l.translations) loop
    if (t ->> 'reviewed')::boolean is true then
      tr := tr || jsonb_build_object(lang, jsonb_build_object('title', coalesce(t ->> 'title', _l.title), 'summary', coalesce(t ->> 'summary', ''),
        'objectives', coalesce(t -> 'objectives', '[]'), 'content', private.studio_public_content(coalesce(t -> 'content', '{"sections":[]}'))));
    end if;
  end loop;
  update public.studio_publications set title = _l.title, subject = _l.subject, grade = _l.grade, language = _l.language,
    objectives = _l.objectives, summary = _l.summary, content = private.studio_public_content(_l.content), translations = tr, updated_at = now()
   where id = _pub;
  delete from private.studio_answer_keys where publication_id = _pub;
  for s in select * from jsonb_array_elements(coalesce(_l.content -> 'sections', '[]')) loop
    for b in select * from jsonb_array_elements(coalesce(s -> 'blocks', '[]')) loop
      if b ->> 'type' = 'question' then
        insert into private.studio_answer_keys (publication_id, block_id, correct, explanation)
        values (_pub, b ->> 'id', (b ->> 'correct')::int, coalesce(b ->> 'explanation', '')) on conflict do nothing;
      end if;
    end loop;
  end loop;
  delete from public.studio_publication_resources where publication_id = _pub;
  insert into public.studio_publication_resources (publication_id, resource_id, name, kind, path, url)
  select _pub, r.id, r.name, r.kind, r.path, r.url from public.studio_resources r
   where r.owner_id = _l.tutor_id and r.id in (select private.studio_resource_ids(_l.content));
end $$;

-- Tell students (and their parents) when a publication is released or updated, once per version.
create or replace function private.studio_announce(_pub uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.studio_publications; r record; first boolean;
begin
  select * into p from public.studio_publications where id = _pub;
  if p.status = 'unpublished' or p.publish_at > now() or p.notified_version >= p.version then return; end if;
  first := p.notified_version = 0;
  for r in select m.student_id from public.circle_members m where m.circle_id = p.circle_id and m.status = 'active'
             and (p.audience = 'all' or m.student_id = any (p.student_ids)) loop
    perform private.notify(r.student_id, 'lesson', (case when first then 'New lesson: ' else 'Lesson updated: ' end) || left(p.title, 80),
      'From ' || private.first_name(p.tutor_id) || '.', '#student/learn', null, 'les:' || _pub || ':' || p.version);
    perform private.notify_parents(r.student_id, 'lesson', private.first_name(r.student_id) || (case when first then ' has a new lesson' else '''s lesson was updated' end),
      '“' || left(p.title, 80) || '”.', '#parent/learn', 'les:' || _pub || ':' || p.version);
  end loop;
  update public.studio_publications set status = 'live', notified_version = p.version where id = _pub;
end $$;

create or replace function public.studio_publish(_lesson uuid, _p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v jsonb; l public.studio_lessons; pid uuid; ids uuid[];
begin
  v := public.studio_validate(_lesson, _p);
  if jsonb_array_length(v -> 'errors') > 0 then raise exception '%', v -> 'errors' ->> 0; end if;
  select * into l from public.studio_lessons where id = _lesson and tutor_id = (select auth.uid());
  select coalesce(array_agg(x::uuid), '{}') into ids from jsonb_array_elements_text(coalesce(_p -> 'student_ids', '[]')) x;
  insert into public.studio_publications (lesson_id, tutor_id, circle_id, audience, student_ids, status, publish_at, available_from, available_until, title, content)
  values (_lesson, l.tutor_id, (_p ->> 'circle_id')::uuid, coalesce(_p ->> 'audience', 'all'), case when coalesce(_p ->> 'audience', 'all') = 'selected' then ids else '{}' end,
          'scheduled', coalesce(nullif(_p ->> 'publish_at', '')::timestamptz, now()), nullif(_p ->> 'available_from', '')::timestamptz,
          nullif(_p ->> 'available_until', '')::timestamptz, l.title, '{}')
  returning id into pid;
  perform private.studio_fill(pid, l);
  perform public.studio_save_lesson(_lesson, '{}'::jsonb, l.rev, 'publish'); -- keep the published version in the history
  perform private.studio_announce(pid);
  perform public.audit('studio.publish', pid, jsonb_build_object('lesson', _lesson, 'circle', _p ->> 'circle_id', 'audience', coalesce(_p ->> 'audience', 'all')));
  return pid;
end $$;
revoke execute on function public.studio_publish(uuid, jsonb) from public, anon;
grant execute on function public.studio_publish(uuid, jsonb) to authenticated;

-- Update a publication: latest draft and/or new audience or dates.
create or replace function public.studio_update_publication(_pub uuid, _p jsonb, _content boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.studio_publications; l public.studio_lessons; v jsonb; ids uuid[]; merged jsonb;
begin
  select * into p from public.studio_publications where id = _pub and tutor_id = (select auth.uid()) for update;
  if not found then raise exception 'Publication not found.' using errcode = '42501'; end if;
  merged := jsonb_build_object('circle_id', p.circle_id, 'audience', p.audience, 'student_ids', to_jsonb(p.student_ids),
    'publish_at', p.publish_at, 'available_from', p.available_from, 'available_until', p.available_until) || coalesce(_p, '{}');
  v := public.studio_validate(p.lesson_id, merged);
  if jsonb_array_length(v -> 'errors') > 0 then raise exception '%', v -> 'errors' ->> 0; end if;
  select coalesce(array_agg(x::uuid), '{}') into ids from jsonb_array_elements_text(coalesce(merged -> 'student_ids', '[]')) x;
  update public.studio_publications set circle_id = (merged ->> 'circle_id')::uuid, audience = merged ->> 'audience',
    student_ids = case when merged ->> 'audience' = 'selected' then ids else '{}' end,
    publish_at = coalesce(nullif(merged ->> 'publish_at', '')::timestamptz, publish_at),
    available_from = nullif(merged ->> 'available_from', '')::timestamptz, available_until = nullif(merged ->> 'available_until', '')::timestamptz,
    status = case when status = 'unpublished' then 'scheduled' else status end,
    version = case when _content then version + 1 else version end, updated_at = now()
   where id = _pub;
  if _content then
    select * into l from public.studio_lessons where id = p.lesson_id;
    perform private.studio_fill(_pub, l);
  end if;
  perform private.studio_announce(_pub);
  perform public.audit('studio.update', _pub, jsonb_build_object('content', _content));
end $$;
revoke execute on function public.studio_update_publication(uuid, jsonb, boolean) from public, anon;
grant execute on function public.studio_update_publication(uuid, jsonb, boolean) to authenticated;

create or replace function public.studio_unpublish(_pub uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_publications set status = 'unpublished', updated_at = now() where id = _pub and tutor_id = (select auth.uid());
  if not found then raise exception 'Publication not found.' using errcode = '42501'; end if;
  perform public.audit('studio.unpublish', _pub, '{}'::jsonb);
end $$;
revoke execute on function public.studio_unpublish(uuid) from public, anon;
grant execute on function public.studio_unpublish(uuid) to authenticated;

-- Scheduled publications are released (and announced) every 5 minutes.
create or replace function private.studio_release() returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select id from public.studio_publications where status = 'scheduled' and publish_at <= now() loop
    perform private.studio_announce(r.id);
  end loop;
end $$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('ssc-studio-release') where exists (select 1 from cron.job where jobname = 'ssc-studio-release');
    perform cron.schedule('ssc-studio-release', '*/5 * * * *', 'select private.studio_release()');
  end if;
end $$;

-- ================================================================= students, parents, progress
create table if not exists public.studio_progress (
  publication_id uuid not null references public.studio_publications (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  opened_at timestamptz not null default now(),
  completed_at timestamptz,
  answers jsonb not null default '{}'::jsonb,   -- block id -> {choice, correct}
  primary key (publication_id, student_id)
);
alter table public.studio_progress enable row level security;
drop policy if exists "studio progress: student, parents, tutor" on public.studio_progress;
create policy "studio progress: student, parents, tutor" on public.studio_progress for select to authenticated
  using (student_id = (select auth.uid()) or private.is_parent_of(student_id)
         or exists (select 1 from public.studio_publications p where p.id = publication_id and p.tutor_id = (select auth.uid())));
revoke insert, update, delete on public.studio_progress from authenticated, anon;
grant select on public.studio_progress to authenticated;

-- Lessons the caller can see: their own (students) or their children's (parents).
create or replace function public.studio_my_lessons()
returns table (id uuid, title text, subject text, grade text, tutor text, circle text, released_at timestamptz, available_until timestamptz,
               languages jsonb, child_id uuid, child text, opened_at timestamptz, completed_at timestamptz, answered int, correct int, questions int)
language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  who as (select uid as sid from me
          union select l.student_id from public.parent_links l, me where l.parent_id = me.uid)
  select p.id, p.title, p.subject, p.grade, private.first_name(p.tutor_id), c.name, p.publish_at, p.available_until,
         (select coalesce(jsonb_agg(k), '[]') from jsonb_object_keys(p.translations) k) || to_jsonb(array[p.language]),
         case when w.sid = (select uid from me) then null else w.sid end,
         case when w.sid = (select uid from me) then null else private.first_name(w.sid) end,
         g.opened_at, g.completed_at,
         (select count(*)::int from jsonb_object_keys(coalesce(g.answers, '{}'))),
         (select count(*)::int from jsonb_each(coalesce(g.answers, '{}')) e where (e.value ->> 'correct')::boolean),
         (select count(*)::int from private.studio_answer_keys k where k.publication_id = p.id)
    from public.studio_publications p
    join public.study_circles c on c.id = p.circle_id
    join who w on private.studio_in_audience(p, w.sid)
    left join public.studio_progress g on g.publication_id = p.id and g.student_id = w.sid
   where p.status <> 'unpublished' and p.publish_at <= now()
     and (p.available_from is null or p.available_from <= now()) and (p.available_until is null or p.available_until > now())
   order by p.publish_at desc;
$$;

-- A student opens a lesson (recorded for progress).
create or replace function public.studio_open(_pub uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.studio_publications; uid uuid := (select auth.uid()); g public.studio_progress;
begin
  select * into p from public.studio_publications where id = _pub;
  if not found or not private.studio_pub_visible(p, uid) then raise exception 'This lesson isn''t available to you.' using errcode = '42501'; end if;
  if private.studio_in_audience(p, uid) then
    insert into public.studio_progress (publication_id, student_id) values (_pub, uid) on conflict do nothing;
    select * into g from public.studio_progress where publication_id = _pub and student_id = uid;
  end if;
  return jsonb_build_object('answers', coalesce(g.answers, '{}'), 'completed_at', g.completed_at, 'student', private.studio_in_audience(p, uid));
end $$;

-- Check one answer. Only students in the audience can answer; the explanation is revealed after answering.
create or replace function public.studio_answer(_pub uuid, _block text, _choice int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare p public.studio_publications; uid uuid := (select auth.uid()); k private.studio_answer_keys; prev jsonb;
begin
  select * into p from public.studio_publications where id = _pub;
  if not found or not private.studio_pub_visible(p, uid) or not private.studio_in_audience(p, uid) then
    raise exception 'Only students in this lesson can answer.' using errcode = '42501';
  end if;
  select * into k from private.studio_answer_keys where publication_id = _pub and block_id = _block;
  if not found then raise exception 'Question not found.'; end if;
  insert into public.studio_progress (publication_id, student_id) values (_pub, uid) on conflict do nothing;
  select answers -> _block into prev from public.studio_progress where publication_id = _pub and student_id = uid;
  if prev is null then -- the first answer counts for progress; later tries are practice
    update public.studio_progress set answers = answers || jsonb_build_object(_block, jsonb_build_object('choice', _choice, 'correct', _choice = k.correct))
     where publication_id = _pub and student_id = uid;
  end if;
  return jsonb_build_object('correct', _choice = k.correct, 'correct_index', k.correct, 'explanation', k.explanation, 'first', prev is null);
end $$;

create or replace function public.studio_complete(_pub uuid, _done boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.studio_publications; uid uuid := (select auth.uid());
begin
  select * into p from public.studio_publications where id = _pub;
  if not found or not private.studio_pub_visible(p, uid) or not private.studio_in_audience(p, uid) then raise exception 'Not available.' using errcode = '42501'; end if;
  insert into public.studio_progress (publication_id, student_id, completed_at) values (_pub, uid, case when _done then now() end)
  on conflict (publication_id, student_id) do update set completed_at = case when _done then coalesce(public.studio_progress.completed_at, now()) end;
end $$;

-- Tutor: everyone a publication is for, with progress.
create or replace function public.studio_progress_report(_pub uuid)
returns table (student_id uuid, student text, opened_at timestamptz, completed_at timestamptz, answered int, correct int, questions int)
language plpgsql stable security definer set search_path = '' as $$
declare p public.studio_publications;
begin
  select * into p from public.studio_publications where id = _pub and tutor_id = (select auth.uid());
  if not found then raise exception 'Publication not found.' using errcode = '42501'; end if;
  return query
  select m.student_id, private.first_name(m.student_id), g.opened_at, g.completed_at,
         (select count(*)::int from jsonb_object_keys(coalesce(g.answers, '{}'))),
         (select count(*)::int from jsonb_each(coalesce(g.answers, '{}')) e where (e.value ->> 'correct')::boolean),
         (select count(*)::int from private.studio_answer_keys k where k.publication_id = p.id)
    from public.circle_members m left join public.studio_progress g on g.publication_id = p.id and g.student_id = m.student_id
   where m.circle_id = p.circle_id and m.status = 'active' and (p.audience = 'all' or m.student_id = any (p.student_ids))
   order by 2;
end $$;

-- Tutor: active members of one of their circles, for choosing students.
create or replace function public.studio_circle_students(_circle uuid)
returns table (student_id uuid, name text) language sql stable security definer set search_path = '' as $$
  select m.student_id, private.first_name(m.student_id) from public.circle_members m join public.study_circles c on c.id = m.circle_id
   where c.id = _circle and c.tutor_id = (select auth.uid()) and m.status = 'active' order by 2;
$$;

-- ================================================================= AI usage for lesson preparation and translation
create table if not exists private.studio_ai_usage (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  requests int not null default 0,
  chars int not null default 0,
  primary key (user_id, day)
);
create or replace function public.studio_ai_begin(_kind text, _chars int)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); u private.studio_ai_usage;
begin
  if uid is null or not public.is_active_user() then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  if not public.has_role('tutor') then return jsonb_build_object('ok', false, 'reason', 'role'); end if;
  if _kind not in ('lesson', 'translate') or _chars is null or _chars not between 1 and 200000 then return jsonb_build_object('ok', false, 'reason', 'bad_request'); end if;
  insert into private.studio_ai_usage (user_id, day, requests, chars) values (uid, current_date, 1, _chars)
  on conflict (user_id, day) do update set requests = private.studio_ai_usage.requests + 1, chars = private.studio_ai_usage.chars + excluded.chars
  returning * into u;
  if u.requests > 60 or u.chars > 400000 then
    update private.studio_ai_usage set requests = requests - 1, chars = chars - _chars where user_id = uid and day = current_date;
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  return jsonb_build_object('ok', true, 'remaining', 60 - u.requests);
end $$;

do $$ declare f text; begin
  foreach f in array array['public.studio_my_lessons()', 'public.studio_open(uuid)', 'public.studio_answer(uuid, text, int)', 'public.studio_complete(uuid, boolean)',
    'public.studio_progress_report(uuid)', 'public.studio_circle_students(uuid)', 'public.studio_ai_begin(text, int)'] loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
