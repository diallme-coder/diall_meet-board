-- 0024: curriculum distribution for administrators, and the sidebar's badge counts.
-- Additive only: one new table, one widened check, new functions, one replaced function
-- (set_admin_scopes gains the 'curriculum' scope). Administrators see counts of copied and
-- published lessons and of students reached, never lesson contents, notes or student work.

-- 1. A new admin scope: 'curriculum' (browse the Course Library, assign courses, see the report).
alter table private.admin_scopes drop constraint if exists admin_scopes_scope_check;
alter table private.admin_scopes add constraint admin_scopes_scope_check
  check (scope in ('users', 'families', 'support', 'reports', 'security', 'curriculum'));

create or replace function public.set_admin_scopes(_user uuid, _scopes text[])
returns void language plpgsql security definer set search_path = '' as $$
declare before text[];
begin
  perform public.assert_staff(true);
  perform private.require_stepup();
  if not exists (select 1 from public.user_roles where user_id = _user and role = 'admin') then raise exception 'That person isn''t an administrator.'; end if;
  select coalesce(array_agg(scope order by scope), '{}') into before from private.admin_scopes where user_id = _user;
  delete from private.admin_scopes where user_id = _user;
  insert into private.admin_scopes (user_id, scope, granted_by)
  select _user, s, (select auth.uid()) from unnest(coalesce(_scopes, '{}')) s
   where s in ('users', 'families', 'support', 'reports', 'security', 'curriculum') on conflict do nothing;
  insert into public.audit_log (actor_id, action, target_id, details) values ((select auth.uid()), 'admin.scopes_changed', _user, jsonb_build_object('before', before, 'after', _scopes));
  perform private.log_event('privilege_change', 'high', 'database', (select auth.uid()), _user, jsonb_build_object('scopes', _scopes));
end $$;

-- 2. Which courses an administrator has given to which tutors.
create table if not exists public.curriculum_assignments (
  id uuid primary key default gen_random_uuid(),
  course_id text not null references public.library_courses (id) on delete cascade,
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  assigned_by uuid references public.profiles (id) on delete set null,
  due_on date,
  note text not null default '' check (char_length(note) <= 500),
  status text not null default 'assigned' check (status in ('assigned', 'in_progress', 'done', 'withdrawn')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (course_id, tutor_id)
);
create index if not exists curriculum_assignments_tutor_idx on public.curriculum_assignments (tutor_id);
alter table public.curriculum_assignments enable row level security;
revoke all on public.curriculum_assignments from anon;
grant select on public.curriculum_assignments to authenticated;
drop policy if exists "curriculum: tutor reads own" on public.curriculum_assignments;
create policy "curriculum: tutor reads own" on public.curriculum_assignments for select to authenticated
  using (tutor_id = (select auth.uid()) and status <> 'withdrawn');
-- No insert/update/delete policies: changes go through the functions below.

-- Staff with the curriculum scope.
create or replace function private.require_curriculum()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  perform private.require_scope('curriculum');
end $$;

-- 3. The catalog: every course with its lesson count and how many tutors have it.
create or replace function public.curriculum_catalog()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_curriculum();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'level', c.level, 'grade', c.grade, 'subject', c.subject, 'language', c.language,
      'difficulty', c.difficulty, 'description', c.description,
      'lessons', (select count(*) from public.library_lessons l where l.course_id = c.id),
      'tutors', (select count(*) from public.curriculum_assignments a where a.course_id = c.id and a.status <> 'withdrawn'))
    order by c.sort, c.title) from public.library_courses c), '[]'::jsonb);
end $$;

-- One course's outline (titles, objectives and summaries; library material, not anyone's private work).
create or replace function public.curriculum_course(_course text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.require_curriculum();
  select jsonb_build_object('id', c.id, 'title', c.title, 'level', c.level, 'grade', c.grade, 'subject', c.subject,
      'description', c.description,
      'lessons', coalesce((select jsonb_agg(jsonb_build_object('number', l.number, 'title', l.title, 'duration_min', l.duration_min,
          'objectives', l.objectives, 'summary', l.summary) order by l.number) from public.library_lessons l where l.course_id = c.id), '[]'::jsonb))
    into r from public.library_courses c where c.id = _course;
  if r is null then raise exception 'That course isn''t in the library.' using errcode = 'P0002'; end if;
  return r;
end $$;

-- Approved tutors to choose from (name and subjects only), with an optional name search.
create or replace function public.curriculum_tutors(_q text default '')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare q text := left(coalesce(trim(_q), ''), 80);
begin
  perform private.require_curriculum();
  return coalesce((select jsonb_agg(t order by t->>'name') from (
    select jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), 'Unnamed tutor'), 'subjects', coalesce(to_jsonb(p.subjects), '[]'::jsonb)) t
      from public.profiles p
     where exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'tutor')
       and coalesce(p.status, 'active') = 'active'
       and (q = '' or p.full_name ilike '%' || replace(replace(q, '%', ''), '_', '') || '%')
     limit 200) x), '[]'::jsonb);
end $$;

-- Give a course to tutors (again, if it was withdrawn). Each tutor is told once per assignment.
create or replace function public.curriculum_assign(_course text, _tutors uuid[], _due date default null, _note text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t uuid; n int := 0; ctitle text; aid uuid;
begin
  perform private.require_curriculum();
  select title into ctitle from public.library_courses where id = _course;
  if ctitle is null then raise exception 'That course isn''t in the library.' using errcode = 'P0002'; end if;
  if _tutors is null or cardinality(_tutors) = 0 then raise exception 'Choose at least one tutor.' using errcode = '22023'; end if;
  if cardinality(_tutors) > 100 then raise exception 'Assign to at most 100 tutors at a time.' using errcode = '22023'; end if;
  if _due is not null and _due < current_date then raise exception 'The due date is in the past.' using errcode = '22023'; end if;
  if char_length(coalesce(_note, '')) > 500 then raise exception 'Keep the note under 500 characters.' using errcode = '22023'; end if;
  foreach t in array (select array_agg(distinct x) from unnest(_tutors) x) loop
    if not exists (select 1 from public.user_roles r where r.user_id = t and r.role = 'tutor') then
      raise exception 'One of the people chosen isn''t a tutor.' using errcode = '22023';
    end if;
    insert into public.curriculum_assignments as a (course_id, tutor_id, assigned_by, due_on, note)
    values (_course, t, (select auth.uid()), _due, coalesce(_note, ''))
    on conflict (course_id, tutor_id) do update
      set due_on = excluded.due_on, note = excluded.note, assigned_by = excluded.assigned_by, updated_at = now(),
          status = case when a.status = 'withdrawn' then 'assigned' else a.status end
    returning id into aid;
    perform private.notify(t, 'curriculum', 'New course to teach: ' || left(ctitle, 80),
      case when _due is null then 'An administrator added this course to your Teaching Studio.'
           else 'An administrator added this course to your Teaching Studio. Please have it ready by ' || to_char(_due, 'FMMonth FMDD, YYYY') || '.' end,
      '#tutor/studio', null, 'curriculum:' || aid::text || ':' || coalesce(_due::text, '-'));
    n := n + 1;
  end loop;
  perform public.audit('curriculum.assigned', null, jsonb_build_object('course', _course, 'tutors', n, 'due', _due));
  return jsonb_build_object('assigned', n);
end $$;

create or replace function public.curriculum_unassign(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  perform private.require_curriculum();
  update public.curriculum_assignments set status = 'withdrawn', updated_at = now() where id = _id and status <> 'withdrawn'
  returning course_id, tutor_id into r;
  if r is null then raise exception 'That assignment doesn''t exist or was already withdrawn.' using errcode = 'P0002'; end if;
  perform public.audit('curriculum.withdrawn', r.tutor_id, jsonb_build_object('course', r.course_id));
end $$;

-- Per-assignment progress, as counts only.
create or replace function private.curriculum_counts(_course text, _tutor uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with ll as (select id from public.library_lessons where course_id = _course),
  copies as (select s.id from public.studio_lessons s where s.tutor_id = _tutor and not s.archived and s.library_lesson_id in (select id from ll)),
  pubs as (select p.id from public.studio_publications p where p.tutor_id = _tutor and p.status = 'live' and p.lesson_id in (select id from copies))
  select jsonb_build_object(
    'lessons_total', (select count(*) from ll),
    'lessons_copied', (select count(distinct s.library_lesson_id) from public.studio_lessons s where s.id in (select id from copies)),
    'lessons_published', (select count(distinct p.lesson_id) from public.studio_publications p where p.id in (select id from pubs)),
    'students_reached', (select count(distinct g.student_id) from public.studio_progress g where g.publication_id in (select id from pubs)));
$$;

create or replace function public.curriculum_report()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_curriculum();
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', a.id, 'course_id', a.course_id, 'course', c.title, 'tutor_id', a.tutor_id,
      'tutor', coalesce(nullif(p.full_name, ''), 'Unnamed tutor'), 'due_on', a.due_on, 'status', a.status, 'note', a.note,
      'assigned_at', a.created_at, 'overdue', (a.due_on is not null and a.due_on < current_date and a.status not in ('done', 'withdrawn'))
    ) || private.curriculum_counts(a.course_id, a.tutor_id) order by a.status = 'withdrawn', a.due_on nulls last, c.title, p.full_name)
    from public.curriculum_assignments a
    join public.library_courses c on c.id = a.course_id
    join public.profiles p on p.id = a.tutor_id), '[]'::jsonb);
end $$;

-- The tutor's own assigned courses, with their own progress.
create or replace function public.my_curriculum()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_role('tutor') then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'course_id', a.course_id, 'course', c.title, 'subject', c.subject,
      'grade', c.grade, 'due_on', a.due_on, 'status', a.status, 'note', a.note) || private.curriculum_counts(a.course_id, a.tutor_id)
      order by a.due_on nulls last, c.title)
    from public.curriculum_assignments a join public.library_courses c on c.id = a.course_id
   where a.tutor_id = (select auth.uid()) and a.status <> 'withdrawn'), '[]'::jsonb);
end $$;

create or replace function public.curriculum_set_status(_id uuid, _status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if _status not in ('assigned', 'in_progress', 'done') then raise exception 'Unknown status.' using errcode = '22023'; end if;
  update public.curriculum_assignments set status = _status, updated_at = now()
   where id = _id and tutor_id = (select auth.uid()) and status <> 'withdrawn';
  if not found then raise exception 'That course isn''t assigned to you.' using errcode = '42501'; end if;
end $$;

-- 4. Sidebar badge counts for the signed-in person. Each count is only filled in when the person
-- could open that page anyway; everything else is 0.
create or replace function public.nav_badges()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); staff boolean := public.is_staff();
begin
  if me is null then return '{}'::jsonb; end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.notifications n where n.user_id = me and n.read_at is null),
    'approvals', case when staff and private.admin_can('users') then (select count(*) from public.tutor_applications t where t.status = 'pending') else 0 end,
    'support', case when staff and private.admin_can('support') then (select count(*) from public.support_tickets s where s.status = 'open') else 0 end,
    'circle_approvals', case when public.has_role('parent') then (select count(*) from public.circle_members m join public.parent_links l on l.student_id = m.student_id
        where l.parent_id = me and m.status = 'pending_parent') else 0 end,
    'due', case when public.has_role('student') then (select count(*) from public.assignments a
        where a.status = 'published' and a.due_at between now() and now() + interval '7 days'
          and (a.student_id = me or a.circle_id in (select c.circle_id from public.circle_members c where c.student_id = me and c.status = 'active'))) else 0 end,
    'curriculum', case when public.has_role('tutor') then (select count(*) from public.curriculum_assignments a where a.tutor_id = me and a.status = 'assigned') else 0 end);
end $$;

revoke all on function private.require_curriculum(), private.curriculum_counts(text, uuid) from public, anon, authenticated;
revoke all on function public.curriculum_catalog(), public.curriculum_course(text), public.curriculum_tutors(text),
  public.curriculum_assign(text, uuid[], date, text), public.curriculum_unassign(uuid), public.curriculum_report(),
  public.my_curriculum(), public.curriculum_set_status(uuid, text), public.nav_badges() from public, anon;
grant execute on function public.curriculum_catalog(), public.curriculum_course(text), public.curriculum_tutors(text),
  public.curriculum_assign(text, uuid[], date, text), public.curriculum_unassign(uuid), public.curriculum_report(),
  public.my_curriculum(), public.curriculum_set_status(uuid, text), public.nav_badges() to authenticated;
