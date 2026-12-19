-- SmartShare Classroom, stage 4: progress, attendance, assignments, calendar, parent scheduling.
--
-- * Lessons get a subject, a length, a progress report (feedback, recommendation, 1-5 rating),
--   parent approval for students under 18, and reschedule proposals answered by the other side.
-- * Assignments: a professional assigns work to a student or a Study Circle; submitted homework
--   links to it. Completion rate = assignments submitted / assigned.
-- * Study Circle sessions: scheduled times for a circle's meeting (calendar, reminders, attendance).
-- * calendar_events(), progress_report(student): read-only views shaped per role, through checks.

-- ---------------------------------------------------------------- lessons
alter table public.lessons add column if not exists subject text not null default '' check (char_length(subject) <= 80);
alter table public.lessons add column if not exists duration_minutes int not null default 60 check (duration_minutes between 15 and 240);
alter table public.lessons add column if not exists feedback text not null default '' check (char_length(feedback) <= 2000);
alter table public.lessons add column if not exists recommendation text not null default '' check (char_length(recommendation) <= 1000);
alter table public.lessons add column if not exists progress smallint check (progress between 1 and 5);
alter table public.lessons add column if not exists completed_at timestamptz;
alter table public.lessons add column if not exists proposed_starts_at timestamptz;
alter table public.lessons add column if not exists proposed_by uuid references public.profiles (id) on delete set null;
alter table public.lessons drop constraint if exists lessons_status_check;
alter table public.lessons add constraint lessons_status_check check (status in ('pending_parent', 'scheduled', 'completed', 'cancelled'));
update public.lessons l set subject = r.subject from public.tutoring_requests r where l.request_id = r.id and l.subject = '';
-- Report fields change only through complete_lesson(); tutors keep editing title, time, notes and status.
revoke update on public.lessons from authenticated;
grant update (title, notes) on public.lessons to authenticated;

-- ---------------------------------------------------------------- assignments
create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid references public.profiles (id) on delete cascade,
  circle_id uuid references public.study_circles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  subject text not null default '' check (char_length(subject) <= 80),
  instructions text not null default '' check (char_length(instructions) <= 4000),
  due_at timestamptz,
  created_at timestamptz not null default now(),
  check ((student_id is null) <> (circle_id is null))
);
create index on public.assignments (student_id);
create index on public.assignments (circle_id);
create index on public.assignments (tutor_id);
alter table public.homework add column if not exists assignment_id uuid references public.assignments (id) on delete set null;

create or replace function private.assigned_to(_a public.assignments, _student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _a.student_id = _student or exists (select 1 from public.circle_members m where m.circle_id = _a.circle_id and m.student_id = _student and m.status = 'active');
$$;

alter table public.assignments enable row level security;
create policy "assignments: tutor, assigned students and their parents read" on public.assignments for select to authenticated
  using (tutor_id = (select auth.uid())
         or student_id = (select auth.uid()) or private.is_parent_of(student_id)
         or exists (select 1 from public.circle_members m where m.circle_id = assignments.circle_id and m.status = 'active'
                    and (m.student_id = (select auth.uid()) or private.is_parent_of(m.student_id))));
create policy "assignments: tutor deletes own" on public.assignments for delete to authenticated using (tutor_id = (select auth.uid()));
revoke insert, update on public.assignments from authenticated, anon;

create or replace function public.create_assignment(_title text, _subject text, _instructions text, _due timestamptz, _student uuid default null, _circle uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare aid uuid; r record;
begin
  if not public.has_role('tutor') then raise exception 'Only professionals can assign work.' using errcode = '42501'; end if;
  if (_student is null) = (_circle is null) then raise exception 'Choose one student or one Study Circle.'; end if;
  if _circle is not null and not exists (select 1 from public.study_circles where id = _circle and tutor_id = (select auth.uid())) then
    raise exception 'That isn''t your Study Circle.' using errcode = '42501';
  end if;
  if _student is not null and not (private.works_with((select auth.uid()), _student)
       or exists (select 1 from public.study_circles c join public.circle_members m on m.circle_id = c.id
                  where c.tutor_id = (select auth.uid()) and m.student_id = _student and m.status = 'active')) then
    raise exception 'You can assign work only to your own students.' using errcode = '42501';
  end if;
  if btrim(coalesce(_title, '')) = '' then raise exception 'Give the assignment a title.'; end if;
  insert into public.assignments (tutor_id, student_id, circle_id, title, subject, instructions, due_at)
  values ((select auth.uid()), _student, _circle, left(btrim(_title), 120), left(btrim(coalesce(_subject, '')), 80), left(coalesce(_instructions, ''), 4000), _due)
  returning id into aid;
  for r in select _student as sid where _student is not null
           union select m.student_id from public.circle_members m where m.circle_id = _circle and m.status = 'active' loop
    perform private.notify(r.sid, 'assignment', 'New assignment: ' || left(btrim(_title), 80),
      case when _due is not null then 'Due ' || to_char(_due at time zone 'utc', 'Mon DD, HH24:MI') || ' UTC.' else 'No due date.' end, '#student/assignments', null, 'asg:' || aid);
    perform private.notify_parents(r.sid, 'assignment', private.first_name(r.sid) || ' has a new assignment', '“' || left(btrim(_title), 80) || '”.', '#parent/progress', 'asg:' || aid);
  end loop;
  return aid;
end $$;

-- Homework submitted for an assignment must be the student's own assignment and go to its professional.
drop policy if exists "homework: student submits" on public.homework;
create policy "homework: student submits" on public.homework for insert to authenticated
  with check (
    student_id = (select auth.uid()) and public.has_role('student') and feedback = ''
    and split_part(file_path, '/', 1) = (select auth.uid())::text
    and (tutor_id is null or private.works_with(tutor_id, (select auth.uid()))
         or exists (select 1 from public.study_circles c join public.circle_members m on m.circle_id = c.id
                    where c.tutor_id = homework.tutor_id and m.student_id = (select auth.uid()) and m.status = 'active'))
    and (assignment_id is null or exists (select 1 from public.assignments a where a.id = assignment_id and a.tutor_id = homework.tutor_id
                                          and private.assigned_to(a, (select auth.uid()))))
  );

-- ---------------------------------------------------------------- Study Circle sessions
create table public.circle_sessions (
  id uuid primary key default gen_random_uuid(),
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  starts_at timestamptz not null,
  duration_minutes int not null default 60 check (duration_minutes between 15 and 240),
  status text not null default 'scheduled' check (status in ('scheduled', 'cancelled', 'completed')),
  created_at timestamptz not null default now()
);
create index on public.circle_sessions (circle_id, starts_at);
alter table public.circle_sessions enable row level security;
create policy "circle sessions: whoever can see the circle" on public.circle_sessions for select to authenticated using (private.can_see_circle(circle_id));
revoke insert, update, delete on public.circle_sessions from authenticated, anon;

create or replace function public.schedule_circle_session(_circle uuid, _title text, _starts_at timestamptz, _minutes int default 60)
returns uuid language plpgsql security definer set search_path = '' as $$
declare sid uuid; c public.study_circles;
begin
  select * into c from public.study_circles where id = _circle;
  if not found or c.tutor_id <> (select auth.uid()) then raise exception 'Only the circle''s professional can schedule sessions.' using errcode = '42501'; end if;
  if _starts_at is null or _starts_at < now() - interval '1 hour' then raise exception 'Pick a time in the future.'; end if;
  insert into public.circle_sessions (circle_id, title, starts_at, duration_minutes)
  values (_circle, left(coalesce(nullif(btrim(_title), ''), c.name), 120), _starts_at, greatest(15, least(coalesce(_minutes, 60), 240)))
  returning id into sid;
  return sid;
end $$;

create or replace function public.cancel_circle_session(_session uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.circle_sessions s set status = 'cancelled'
   where s.id = _session and exists (select 1 from public.study_circles c where c.id = s.circle_id and c.tutor_id = (select auth.uid()));
  if not found then raise exception 'Session not found.' using errcode = '42501'; end if;
end $$;

-- ---------------------------------------------------------------- scheduling lessons
-- Students under 18: the lesson waits for a parent's approval before it is on the calendar.
drop function if exists public.schedule_lesson(uuid, text, timestamptz);
create or replace function public.schedule_lesson(_request uuid, _title text, _starts_at timestamptz, _minutes int default 60)
returns public.lessons language plpgsql security definer set search_path = '' as $$
declare r public.tutoring_requests; m public.meetings; l public.lessons; pending boolean;
begin
  if not public.has_role('tutor') then raise exception 'Only professionals can schedule lessons.' using errcode = '42501'; end if;
  select * into r from public.tutoring_requests where id = _request;
  if not found or r.tutor_id <> (select auth.uid()) or r.status <> 'accepted' then
    raise exception 'Accept the request before scheduling a lesson.' using errcode = '42501';
  end if;
  pending := private.is_restricted_student(r.student_id);
  insert into public.meetings (code, host_id, title, kind, access, scheduled_at)
  values (public.new_meeting_code(), (select auth.uid()), left(coalesce(nullif(trim(_title), ''), r.subject), 120), 'lesson', 'invited', _starts_at)
  returning * into m;
  insert into public.meeting_participants (meeting_id, user_id) values (m.id, r.student_id);
  insert into public.lessons (tutor_id, student_id, request_id, meeting_id, title, subject, starts_at, duration_minutes, status)
  values ((select auth.uid()), r.student_id, r.id, m.id, m.title, r.subject, _starts_at, greatest(15, least(coalesce(_minutes, 60), 240)),
          case when pending then 'pending_parent' else 'scheduled' end)
  returning * into l;
  if pending then
    perform private.notify_parents(r.student_id, 'approval_needed', 'Approve a lesson for ' || private.first_name(r.student_id),
      '“' || m.title || '” on ' || to_char(_starts_at at time zone 'utc', 'Mon DD, HH24:MI') || ' UTC.', '#parent/calendar', 'lesson:' || l.id);
  end if;
  return l;
end $$;

-- Who may act on a lesson: its professional, an adult student, or a linked parent.
create or replace function private.lesson_side(_l public.lessons)
returns text language sql stable security definer set search_path = '' as $$
  select case when _l.tutor_id = (select auth.uid()) then 'tutor'
              when private.is_parent_of(_l.student_id) then 'parent'
              when _l.student_id = (select auth.uid()) and not private.is_restricted_student(_l.student_id) then 'student'
              else null end;
$$;

-- Parent: approve a pending lesson. Tutor, parent or adult student: cancel.
create or replace function public.lesson_action(_lesson uuid, _action text)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.lessons; side text; nm text;
begin
  select * into l from public.lessons where id = _lesson for update;
  if not found then raise exception 'Lesson not found.'; end if;
  side := private.lesson_side(l);
  if side is null then raise exception 'You can''t change this lesson.' using errcode = '42501'; end if;
  nm := private.first_name(l.student_id);
  if _action = 'approve' then
    if side <> 'parent' or l.status <> 'pending_parent' then raise exception 'Only a parent can approve this lesson.' using errcode = '42501'; end if;
    update public.lessons set status = 'scheduled' where id = _lesson;
    perform private.notify(l.tutor_id, 'schedule', 'Lesson approved', 'A parent approved “' || l.title || '” with ' || nm || '.', '#tutor/calendar', null, 'lapp:' || l.id);
    perform private.notify(l.student_id, 'schedule', 'New lesson scheduled', '“' || l.title || '”.', '#student/calendar', null, 'lapp:' || l.id);
  elsif _action = 'cancel' then
    if l.status not in ('pending_parent', 'scheduled') then raise exception 'This lesson can''t be cancelled.'; end if;
    update public.lessons set status = 'cancelled', proposed_starts_at = null, proposed_by = null where id = _lesson;
    if side <> 'tutor' then perform private.notify(l.tutor_id, 'schedule', 'Lesson cancelled', '“' || l.title || '” with ' || nm || ' was cancelled.', '#tutor/calendar', null, 'lcan:' || l.id); end if;
    if side <> 'student' then perform private.notify(l.student_id, 'schedule', 'Lesson cancelled', '“' || l.title || '” was cancelled.', '#student/calendar', null, 'lcan:' || l.id); end if;
    if side <> 'parent' then perform private.notify_parents(l.student_id, 'schedule', nm || '''s lesson was cancelled', '“' || l.title || '”.', '#parent/calendar', 'lcan:' || l.id); end if;
  else
    raise exception 'Unknown action.';
  end if;
end $$;

-- Propose a new time. The other side (professional vs. parent/adult student) accepts or declines.
create or replace function public.propose_reschedule(_lesson uuid, _starts_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.lessons; side text; nm text;
begin
  select * into l from public.lessons where id = _lesson for update;
  if not found then raise exception 'Lesson not found.'; end if;
  side := private.lesson_side(l);
  if side is null then raise exception 'You can''t change this lesson.' using errcode = '42501'; end if;
  if l.status not in ('pending_parent', 'scheduled') then raise exception 'Only upcoming lessons can be moved.'; end if;
  if _starts_at is null or _starts_at < now() then raise exception 'Pick a time in the future.'; end if;
  update public.lessons set proposed_starts_at = _starts_at, proposed_by = (select auth.uid()) where id = _lesson;
  nm := private.first_name(l.student_id);
  if side = 'tutor' then
    perform private.notify_parents(l.student_id, 'schedule', 'New time proposed for ' || nm || '''s lesson', '“' || l.title || '” → ' || to_char(_starts_at at time zone 'utc', 'Mon DD, HH24:MI') || ' UTC.', '#parent/calendar', 'resch:' || l.id || ':' || extract(epoch from _starts_at)::bigint);
    if not private.is_restricted_student(l.student_id) then
      perform private.notify(l.student_id, 'schedule', 'New time proposed', '“' || l.title || '”.', '#student/calendar', null, 'resch:' || l.id || ':' || extract(epoch from _starts_at)::bigint);
    end if;
  else
    perform private.notify(l.tutor_id, 'schedule', 'New time requested', '“' || l.title || '” with ' || nm || ' → ' || to_char(_starts_at at time zone 'utc', 'Mon DD, HH24:MI') || ' UTC.', '#tutor/calendar', null, 'resch:' || l.id || ':' || extract(epoch from _starts_at)::bigint);
  end if;
end $$;

create or replace function public.respond_reschedule(_lesson uuid, _accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.lessons; side text; by_tutor boolean;
begin
  select * into l from public.lessons where id = _lesson for update;
  if not found or l.proposed_starts_at is null then raise exception 'There is no new time to answer.'; end if;
  side := private.lesson_side(l);
  by_tutor := l.proposed_by = l.tutor_id;
  if side is null or (by_tutor and side = 'tutor') or (not by_tutor and side <> 'tutor') then
    raise exception 'The other side answers this request.' using errcode = '42501';
  end if;
  if _accept then
    update public.lessons set starts_at = l.proposed_starts_at, proposed_starts_at = null, proposed_by = null where id = _lesson;
    update public.meetings set scheduled_at = l.proposed_starts_at where id = l.meeting_id;
    delete from public.notifications where dedupe_key in ('remind:' || l.id, 'missed:' || l.id); -- allow new reminder and missed checks
  else
    update public.lessons set proposed_starts_at = null, proposed_by = null where id = _lesson;
  end if;
  perform private.notify(l.proposed_by, 'schedule', case when _accept then 'New time accepted' else 'New time declined' end, '“' || l.title || '”.', '', null,
    'resp:' || l.id || ':' || extract(epoch from l.proposed_starts_at)::bigint);
end $$;

-- Professional: finish a lesson with a short progress report for the student and parents.
create or replace function public.complete_lesson(_lesson uuid, _feedback text, _recommendation text, _progress int)
returns void language plpgsql security definer set search_path = '' as $$
declare l public.lessons; nm text;
begin
  select * into l from public.lessons where id = _lesson and tutor_id = (select auth.uid()) for update;
  if not found then raise exception 'Lesson not found.' using errcode = '42501'; end if;
  if _progress is not null and (_progress < 1 or _progress > 5) then raise exception 'Progress is a rating from 1 to 5.'; end if;
  update public.lessons set status = 'completed', completed_at = coalesce(completed_at, now()),
         feedback = left(coalesce(_feedback, ''), 2000), recommendation = left(coalesce(_recommendation, ''), 1000), progress = _progress,
         proposed_starts_at = null, proposed_by = null
   where id = _lesson;
  nm := private.first_name(l.student_id);
  if coalesce(_feedback, '') <> '' or coalesce(_recommendation, '') <> '' then
    perform private.notify(l.student_id, 'homework_reviewed', 'Lesson report: ' || l.title, left(coalesce(nullif(_feedback, ''), _recommendation), 300), '#student/progress', null, 'rep:' || l.id);
    perform private.notify_parents(l.student_id, 'homework_reviewed', 'Progress update for ' || nm, '“' || l.title || '”: ' || left(coalesce(nullif(_feedback, ''), _recommendation), 280), '#parent/progress', 'rep:' || l.id);
  end if;
end $$;

-- Tutors can still mark a lesson cancelled/completed quickly; and edit notes.
create or replace function public.set_lesson_status(_lesson uuid, _status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if _status = 'completed' then perform public.complete_lesson(_lesson, '', '', null); return; end if;
  if _status = 'cancelled' then perform public.lesson_action(_lesson, 'cancel'); return; end if;
  raise exception 'Unknown status.';
end $$;

-- Minors may enter only lessons that are actually scheduled (approved).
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
       or not ((m.kind = 'lesson' and exists (select 1 from public.lessons l where l.meeting_id = m.id and l.student_id = uid and l.status = 'scheduled'))
               or exists (select 1 from public.study_circles c join public.circle_members cm on cm.circle_id = c.id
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

-- ---------------------------------------------------------------- calendar
-- Events for the caller (as professional, student) or for their linked children (as parent).
-- Meeting codes are included only for people who may join (never for a parent; parents use Watch Live).
create or replace function public.calendar_events(_from timestamptz, _to timestamptz)
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (select (select auth.uid()) as uid),
  kids as (select l.student_id from public.parent_links l where l.parent_id = (select uid from me) and public.has_role('parent')),
  ls as (
    select l.*, (l.tutor_id = (select uid from me)) as as_tutor, (l.student_id = (select uid from me)) as as_student,
           (l.student_id in (select student_id from kids)) as as_parent
      from public.lessons l
     where l.starts_at between _from and _to
       and (l.tutor_id = (select uid from me) or l.student_id = (select uid from me) or l.student_id in (select student_id from kids))
  ),
  cs as (
    select s.*, c.name as circle_name, c.subject, c.tutor_id, c.meeting_id, (c.tutor_id = (select uid from me)) as as_tutor,
           exists (select 1 from public.circle_members m where m.circle_id = c.id and m.student_id = (select uid from me) and m.status = 'active') as as_student,
           (select coalesce(jsonb_agg(p.full_name), '[]'::jsonb) from public.circle_members m join public.profiles p on p.id = m.student_id
             where m.circle_id = c.id and m.status = 'active' and m.student_id in (select student_id from kids)) as kid_names
      from public.circle_sessions s join public.study_circles c on c.id = s.circle_id
     where s.starts_at between _from and _to and private.can_see_circle(c.id)
  )
  select coalesce(jsonb_agg(e order by e->>'starts_at'), '[]'::jsonb) from (
    select jsonb_build_object('type', 'lesson', 'id', l.id, 'title', l.title, 'subject', l.subject, 'starts_at', l.starts_at,
      'minutes', l.duration_minutes, 'status', l.status, 'student', sp.full_name, 'tutor', tp.full_name,
      'proposed_starts_at', l.proposed_starts_at, 'proposed_by_me', l.proposed_by = (select uid from me),
      'proposed_by_tutor', l.proposed_by = l.tutor_id,
      'role', case when l.as_tutor then 'tutor' when l.as_student then 'student' else 'parent' end,
      'can_act', l.as_tutor or l.as_parent or (l.as_student and not private.is_restricted_student(l.student_id)),
      'code', case when (l.as_tutor or l.as_student) and l.status = 'scheduled' then mt.code end) as e
      from ls l join public.profiles sp on sp.id = l.student_id join public.profiles tp on tp.id = l.tutor_id
      left join public.meetings mt on mt.id = l.meeting_id
    union all
    select jsonb_build_object('type', 'circle', 'id', s.id, 'title', s.title, 'subject', s.subject, 'circle', s.circle_name,
      'starts_at', s.starts_at, 'minutes', s.duration_minutes, 'status', s.status, 'tutor', tp.full_name,
      'children', s.kid_names, 'role', case when s.as_tutor then 'tutor' when s.as_student then 'student' else 'parent' end,
      'code', case when (s.as_tutor or s.as_student) and s.status = 'scheduled' then mt.code end)
      from cs s join public.profiles tp on tp.id = s.tutor_id left join public.meetings mt on mt.id = s.meeting_id
  ) x;
$$;

-- ---------------------------------------------------------------- progress report
-- For yourself (student) or a linked child (parent). Never homework files or meeting content.
create or replace function public.progress_report(_student uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := coalesce(_student, (select auth.uid()));
begin
  if not (sid = (select auth.uid()) or private.is_parent_of(sid)) then
    raise exception 'You can see progress only for yourself or a linked child.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'student', (select jsonb_build_object('id', p.id, 'name', p.full_name, 'school', p.school) from public.profiles p where p.id = sid),
    'generated_at', now(),
    -- Every past lesson with whether the student was there.
    'attendance', coalesce((select jsonb_agg(x order by x->>'starts_at' desc) from (
        select jsonb_build_object('title', l.title, 'subject', l.subject, 'starts_at', l.starts_at, 'status', l.status, 'tutor', t.full_name,
          'attended', exists (select 1 from public.session_attendance a where a.meeting_id = l.meeting_id and a.user_id = sid
                              and a.joined_at between l.starts_at - interval '30 minutes' and l.starts_at + make_interval(mins => l.duration_minutes)),
          'progress', l.progress, 'feedback', l.feedback, 'recommendation', l.recommendation) as x
        from public.lessons l left join public.profiles t on t.id = l.tutor_id
        where l.student_id = sid and l.status in ('scheduled', 'completed') and l.starts_at < now() - interval '15 minutes'
        order by l.starts_at desc limit 200) q), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(jsonb_build_object('title', a.title, 'subject', a.subject, 'due_at', a.due_at, 'created_at', a.created_at,
        'submitted_at', (select min(h.created_at) from public.homework h where h.assignment_id = a.id and h.student_id = sid),
        'reviewed', exists (select 1 from public.homework h where h.assignment_id = a.id and h.student_id = sid and h.feedback <> ''))
        order by coalesce(a.due_at, a.created_at) desc)
      from public.assignments a where private.assigned_to(a, sid)), '[]'::jsonb),
    'homework', coalesce((select jsonb_agg(jsonb_build_object('title', h.title, 'created_at', h.created_at, 'reviewed', h.feedback <> '', 'feedback', h.feedback)
        order by h.created_at desc) from (select * from public.homework where student_id = sid order by created_at desc limit 100) h), '[]'::jsonb)
  );
end $$;

-- ---------------------------------------------------------------- reminders and missed sessions for circles too
create or replace function private.run_notification_jobs()
returns void language plpgsql security definer set search_path = '' as $$
declare r record; nm text;
begin
  for r in update public.session_attendance a set left_at = a.last_seen
            where a.left_at is null and a.last_seen < now() - interval '3 minutes'
            returning a.* loop
    if private.user_has_role(r.user_id, 'student') and exists (select 1 from public.meetings m where m.id = r.meeting_id and m.kind in ('lesson', 'circle') and m.host_id <> r.user_id) then
      nm := private.first_name(r.user_id);
      perform private.notify_parents(r.user_id, 'session_ended', nm || ' left ' || (select title from public.meetings where id = r.meeting_id),
        'The session ended for ' || nm || '.', '#parent/progress', 'end:' || r.meeting_id || ':' || r.user_id || ':' || to_char(r.last_seen, 'YYYYMMDDHH24'));
    end if;
  end loop;

  for r in select l.* from public.lessons l
            where l.status = 'scheduled' and l.starts_at between now() + interval '20 minutes' and now() + interval '35 minutes' loop
    nm := private.first_name(r.student_id);
    perform private.notify(r.student_id, 'lesson_reminder', 'Lesson in 30 minutes', '“' || r.title || '” starts soon.', '#student/calendar', null, 'remind:' || r.id);
    perform private.notify(r.tutor_id, 'lesson_reminder', 'Lesson in 30 minutes', '“' || r.title || '” with ' || nm || ' starts soon.', '#tutor/calendar', null, 'remind:' || r.id);
    perform private.notify_parents(r.student_id, 'lesson_reminder', nm || '''s lesson starts in 30 minutes', '“' || r.title || '”.', '#parent/home', 'remind:' || r.id);
  end loop;

  for r in select s.id, s.title, c.tutor_id, m.student_id from public.circle_sessions s
             join public.study_circles c on c.id = s.circle_id
             join public.circle_members m on m.circle_id = c.id and m.status = 'active'
            where s.status = 'scheduled' and s.starts_at between now() + interval '20 minutes' and now() + interval '35 minutes' loop
    nm := private.first_name(r.student_id);
    perform private.notify(r.student_id, 'lesson_reminder', 'Study Circle in 30 minutes', '“' || r.title || '” starts soon.', '#student/calendar', null, 'cremind:' || r.id);
    perform private.notify(r.tutor_id, 'lesson_reminder', 'Study Circle in 30 minutes', '“' || r.title || '” starts soon.', '#tutor/calendar', null, 'cremind:' || r.id);
    perform private.notify_parents(r.student_id, 'lesson_reminder', nm || '''s Study Circle starts in 30 minutes', '“' || r.title || '”.', '#parent/home', 'cremind:' || r.id || ':' || r.student_id);
  end loop;

  for r in select l.* from public.lessons l
            where l.status = 'scheduled' and l.meeting_id is not null
              and l.starts_at between now() - interval '6 hours' and now() - interval '15 minutes'
              and not exists (select 1 from public.session_attendance a where a.meeting_id = l.meeting_id and a.user_id = l.student_id
                              and a.joined_at >= l.starts_at - interval '30 minutes') loop
    nm := private.first_name(r.student_id);
    perform private.notify_parents(r.student_id, 'session_missed', nm || ' missed a lesson', '“' || r.title || '” started at ' || to_char(r.starts_at at time zone 'utc', 'HH24:MI') || ' UTC and ' || nm || ' didn''t join.', '#parent/progress', 'missed:' || r.id);
    perform private.notify(r.student_id, 'session_missed', 'You missed a lesson', '“' || r.title || '”. Talk to your professional to reschedule.', '#student/calendar', null, 'missed:' || r.id);
    perform private.notify(r.tutor_id, 'session_missed', nm || ' didn''t join', '“' || r.title || '”.', '#tutor/calendar', null, 'missed:' || r.id);
  end loop;

  for r in select s.id, s.title, s.starts_at, c.meeting_id, m.student_id from public.circle_sessions s
             join public.study_circles c on c.id = s.circle_id
             join public.circle_members m on m.circle_id = c.id and m.status = 'active'
            where s.status = 'scheduled' and s.starts_at between now() - interval '6 hours' and now() - interval '15 minutes'
              and not exists (select 1 from public.session_attendance a where a.meeting_id = c.meeting_id and a.user_id = m.student_id
                              and a.joined_at >= s.starts_at - interval '30 minutes') loop
    nm := private.first_name(r.student_id);
    perform private.notify_parents(r.student_id, 'session_missed', nm || ' missed a Study Circle session', '“' || r.title || '” started at ' || to_char(r.starts_at at time zone 'utc', 'HH24:MI') || ' UTC.', '#parent/progress', 'cmissed:' || r.id || ':' || r.student_id);
  end loop;

  update public.notification_deliveries set status = 'pending' where status = 'sending' and claimed_at < now() - interval '10 minutes';
  delete from public.notification_deliveries where status in ('sent', 'skipped', 'failed') and created_at < now() - interval '30 days';
  delete from public.notifications where created_at < now() - interval '180 days';
end $$;

-- ---------------------------------------------------------------- privileges
revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
revoke execute on function public.bootstrap_super_admin(text) from authenticated;
revoke execute on function public.handle_new_user() from authenticated;
revoke execute on function public.handle_user_email_change() from authenticated;
revoke execute on function public.audit(text, uuid, jsonb) from authenticated;
revoke execute on function public.claim_deliveries(int) from authenticated;
revoke execute on function public.finish_delivery(bigint, boolean, text, boolean) from authenticated;
revoke execute on function public.drop_push_subscription(uuid) from authenticated;
revoke execute on function public.dispatch_secret_ok(text) from authenticated;
revoke execute on function public.get_vapid_keys() from authenticated;
revoke execute on function public.store_vapid_keys(jsonb) from authenticated;
grant execute on function public.join_meeting(text) to anon;
grant execute on function public.list_tutors() to anon;
revoke execute on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated;
revoke execute on function private.notify(uuid, text, text, text, text, uuid, text) from authenticated;
revoke execute on function private.notify_parents(uuid, text, text, text, text, text) from authenticated;
revoke execute on function private.run_notification_jobs() from authenticated;
revoke execute on function private.kick_dispatch() from authenticated;
