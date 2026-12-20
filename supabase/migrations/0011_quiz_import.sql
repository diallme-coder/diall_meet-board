-- Stage 8: question import support.
-- 1. Parents of assigned students hear about new quizzes too (students were already notified).
-- 2. Progress reports include released quiz results, so progress dashboards show them.
-- Question import itself runs in the professional's browser; the database rules for saving
-- and publishing quizzes (approved professionals only, own circles only, answer keys hidden,
-- every AI question checked) are unchanged from 0010.

create or replace function private.quiz_announce(_quiz uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.quizzes; r record; due text;
begin
  select * into q from public.quizzes where id = _quiz;
  if not found or not private.quiz_open(q) then return; end if;
  due := coalesce('Due ' || to_char(q.due_at at time zone 'UTC', 'Mon DD, HH24:MI') || ' UTC', 'No deadline') || coalesce(' · ' || q.time_limit_minutes || ' min', '');
  for r in select m.student_id from public.circle_members m where m.circle_id = q.circle_id and m.status = 'active' loop
    if private.quiz_assigned(q, r.student_id) then
      perform private.notify(r.student_id, 'quiz', 'New quiz: ' || left(q.title, 80), due, '#student/quizzes', null, 'quiz-new-' || _quiz || '-' || r.student_id);
      perform private.notify_parents(r.student_id, 'quiz', private.first_name(r.student_id) || ' has a new quiz: ' || left(q.title, 60), due, '#parent/grades', 'quiz-new-' || _quiz || '-' || r.student_id);
    end if;
  end loop;
end $$;
revoke execute on function private.quiz_announce(uuid) from public, anon, authenticated;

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
        order by h.created_at desc) from (select * from public.homework where student_id = sid order by created_at desc limit 100) h), '[]'::jsonb),
    -- Quiz results, only once the professional's release rule allows the student to see them.
    'quizzes', coalesce((select jsonb_agg(x order by x->>'submitted_at') from (
        select jsonb_build_object('title', q.title, 'subject', q.subject, 'tutor', t.full_name, 'submitted_at', min(a.submitted_at),
          'best', max(a.percent), 'passed', bool_or(a.passed), 'attempts', count(*), 'pass_percent', q.pass_percent) as x
        from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id left join public.profiles t on t.id = q.tutor_id
        where a.student_id = sid and a.submitted_at is not null and private.results_released(q)
        group by q.id, q.title, q.subject, t.full_name, q.pass_percent
        order by min(a.submitted_at) desc limit 200) z), '[]'::jsonb)
  );
end $$;
