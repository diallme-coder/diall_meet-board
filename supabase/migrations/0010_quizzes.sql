-- Stage 7: quizzes and exams with automatic grading, gradebook, question bank and analytics.
--
-- Security model:
--   * Professionals read and write only their own quizzes, questions and bank (RLS on tutor_id).
--   * Students and parents never read quiz tables directly. They go through functions that
--     leave out correct answers until results are released by the quiz's rules.
--   * Grading happens in the database (grade_attempt), never in the browser.
--   * Quizzes are published only to the professional's own Study Circle members. Students
--     under 18 need an active parent link (and consent if under 13), like every other tool.
--   * Administrators can't read quiz content or grades (private tutoring content).

-- ---------------------------------------------------------------- tables
create table public.quizzes (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  circle_id uuid references public.study_circles (id) on delete set null,
  title text not null check (char_length(title) between 1 and 120),
  subject text not null default '' check (char_length(subject) <= 80),
  level text check (level in ('elementary', 'middle', 'high', 'college')),
  instructions text not null default '' check (char_length(instructions) <= 2000),
  source text not null default 'manual' check (source in ('manual', 'ai', 'hybrid')),
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  publish_at timestamptz,
  published_at timestamptz,
  due_at timestamptz,
  time_limit_minutes int check (time_limit_minutes between 1 and 300),
  max_attempts int not null default 1 check (max_attempts between 1 and 10),
  pass_percent int not null default 60 check (pass_percent between 0 and 100),
  shuffle_questions boolean not null default false,
  show_explanations boolean not null default true,
  show_answers boolean not null default true,
  results_visibility text not null default 'immediate' check (results_visibility in ('immediate', 'after_due', 'manual')),
  results_released_at timestamptz,
  assign_all boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.quizzes (tutor_id, created_at desc);
create index on public.quizzes (circle_id);

create table public.quiz_questions (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  position int not null,
  kind text not null check (kind in ('mcq', 'tf')),
  prompt text not null check (char_length(prompt) between 1 and 1000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6),
  correct_index int not null check (correct_index between 0 and 5),
  points numeric(6,2) not null default 1 check (points > 0 and points <= 100),
  explanation text not null default '' check (char_length(explanation) <= 1000),
  ai_generated boolean not null default false,
  reviewed boolean not null default true
);
create index on public.quiz_questions (quiz_id, position);

create table public.quiz_assignees (
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  primary key (quiz_id, student_id)
);

create table public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  attempt_no int not null,
  started_at timestamptz not null default now(),
  expires_at timestamptz,
  submitted_at timestamptz,
  auto_submitted boolean not null default false,
  question_order uuid[] not null,
  answers jsonb not null default '{}'::jsonb,
  score numeric(8,2),
  max_score numeric(8,2),
  percent numeric(5,1),
  passed boolean,
  unique (quiz_id, student_id, attempt_no)
);
create index on public.quiz_attempts (student_id, submitted_at desc);
create unique index quiz_attempts_one_open on public.quiz_attempts (quiz_id, student_id) where submitted_at is null;

create table public.question_bank (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  subject text not null default '' check (char_length(subject) <= 80),
  level text check (level in ('elementary', 'middle', 'high', 'college')),
  kind text not null check (kind in ('mcq', 'tf')),
  prompt text not null check (char_length(prompt) between 1 and 1000),
  options jsonb not null check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) between 2 and 6),
  correct_index int not null check (correct_index between 0 and 5),
  points numeric(6,2) not null default 1 check (points > 0 and points <= 100),
  explanation text not null default '' check (char_length(explanation) <= 1000),
  ai_generated boolean not null default false,
  created_at timestamptz not null default now()
);
create index on public.question_bank (tutor_id, created_at desc);

alter table public.quizzes enable row level security;
alter table public.quiz_questions enable row level security;
alter table public.quiz_assignees enable row level security;
alter table public.quiz_attempts enable row level security;
alter table public.question_bank enable row level security;

create policy "quizzes: owner reads" on public.quizzes for select to authenticated using (tutor_id = (select auth.uid()));
create policy "quiz questions: owner reads" on public.quiz_questions for select to authenticated
  using (exists (select 1 from public.quizzes q where q.id = quiz_id and q.tutor_id = (select auth.uid())));
create policy "quiz assignees: owner reads" on public.quiz_assignees for select to authenticated
  using (exists (select 1 from public.quizzes q where q.id = quiz_id and q.tutor_id = (select auth.uid())));
create policy "quiz attempts: quiz owner reads" on public.quiz_attempts for select to authenticated
  using (exists (select 1 from public.quizzes q where q.id = quiz_id and q.tutor_id = (select auth.uid())));
revoke insert, update, delete on public.quizzes, public.quiz_questions, public.quiz_assignees, public.quiz_attempts from anon, authenticated;

create policy "bank: owner reads" on public.question_bank for select to authenticated using (tutor_id = (select auth.uid()));
create policy "bank: professional adds" on public.question_bank for insert to authenticated
  with check (tutor_id = (select auth.uid()) and public.has_role('tutor'));
create policy "bank: owner edits" on public.question_bank for update to authenticated
  using (tutor_id = (select auth.uid())) with check (tutor_id = (select auth.uid()) and public.has_role('tutor'));
create policy "bank: owner deletes" on public.question_bank for delete to authenticated using (tutor_id = (select auth.uid()));
revoke all on public.question_bank from anon;
grant select, insert, update, delete on public.question_bank to authenticated;

-- ---------------------------------------------------------------- helpers
create or replace function private.quiz_assigned(_q public.quizzes, _student uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select _q.circle_id is not null
     and exists (select 1 from public.circle_members m where m.circle_id = _q.circle_id and m.student_id = _student and m.status = 'active')
     and (_q.assign_all or exists (select 1 from public.quiz_assignees a where a.quiz_id = _q.id and a.student_id = _student))
     and (not private.is_restricted_student(_student) or private.has_parent(_student));
$$;

create or replace function private.quiz_open(_q public.quizzes)
returns boolean language sql stable set search_path = '' as $$
  select _q.status = 'published' and coalesce(_q.publish_at, _q.published_at) <= now() and (_q.due_at is null or _q.due_at > now());
$$;

create or replace function private.quiz_visible(_q public.quizzes)
returns boolean language sql stable set search_path = '' as $$
  select _q.status in ('published', 'closed') and coalesce(_q.publish_at, _q.published_at) <= now();
$$;

-- Are results (scores) visible to students and parents?
create or replace function private.results_released(_q public.quizzes)
returns boolean language sql stable set search_path = '' as $$
  select _q.results_released_at is not null
      or _q.results_visibility = 'immediate'
      or (_q.results_visibility = 'after_due' and _q.due_at is not null and _q.due_at <= now());
$$;

create or replace function private.clean_options(_kind text, _opts jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare o jsonb := '[]'::jsonb; e jsonb;
begin
  if _kind = 'tf' then return '["True","False"]'::jsonb; end if;
  if jsonb_typeof(_opts) <> 'array' then raise exception 'Each multiple-choice question needs answer options.'; end if;
  for e in select * from jsonb_array_elements(_opts) loop
    if jsonb_typeof(e) <> 'string' or char_length(btrim(e #>> '{}')) = 0 then raise exception 'Answer options can''t be empty.'; end if;
    if char_length(e #>> '{}') > 300 then raise exception 'Answer options can be up to 300 characters.'; end if;
    o := o || to_jsonb(btrim(e #>> '{}'));
  end loop;
  if jsonb_array_length(o) not between 2 and 6 then raise exception 'Multiple-choice questions need 2 to 6 options.'; end if;
  return o;
end $$;

-- ---------------------------------------------------------------- professional: build and publish
create or replace function public.save_quiz(_quiz jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); qid uuid := nullif(_quiz->>'id', '')::uuid; cur public.quizzes; c public.study_circles;
  q jsonb; i int := 0; kind text; opts jsonb; ci int; pts numeric; s uuid;
begin
  if not public.has_role('tutor') then raise exception 'Only professionals can create quizzes.' using errcode = '42501'; end if;
  if qid is not null then
    select * into cur from public.quizzes where id = qid and tutor_id = uid for update;
    if not found then raise exception 'Quiz not found.'; end if;
    if cur.status <> 'draft' then raise exception 'Published quizzes can''t be edited. Unpublish it first (only possible before anyone starts).'; end if;
  end if;
  if char_length(btrim(coalesce(_quiz->>'title', ''))) = 0 then raise exception 'Give the quiz a title.'; end if;
  if nullif(_quiz->>'circle_id', '') is not null then
    select * into c from public.study_circles where id = (_quiz->>'circle_id')::uuid;
    if not found or c.tutor_id <> uid then raise exception 'Choose one of your own Study Circles.' using errcode = '42501'; end if;
  end if;
  if jsonb_typeof(coalesce(_quiz->'questions', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(_quiz->'questions', '[]'::jsonb)) > 100 then
    raise exception 'A quiz can have up to 100 questions.';
  end if;

  if qid is null then
    insert into public.quizzes (tutor_id, title) values (uid, btrim(_quiz->>'title')) returning id into qid;
  end if;
  update public.quizzes set
    title = left(btrim(_quiz->>'title'), 120),
    subject = left(btrim(coalesce(_quiz->>'subject', '')), 80),
    level = nullif(_quiz->>'level', ''),
    instructions = left(coalesce(_quiz->>'instructions', ''), 2000),
    source = coalesce(nullif(_quiz->>'source', ''), 'manual'),
    circle_id = nullif(_quiz->>'circle_id', '')::uuid,
    due_at = nullif(_quiz->>'due_at', '')::timestamptz,
    time_limit_minutes = nullif(_quiz->>'time_limit_minutes', '')::int,
    max_attempts = coalesce(nullif(_quiz->>'max_attempts', '')::int, 1),
    pass_percent = coalesce(nullif(_quiz->>'pass_percent', '')::int, 60),
    shuffle_questions = coalesce((_quiz->>'shuffle_questions')::boolean, false),
    show_explanations = coalesce((_quiz->>'show_explanations')::boolean, true),
    show_answers = coalesce((_quiz->>'show_answers')::boolean, true),
    results_visibility = coalesce(nullif(_quiz->>'results_visibility', ''), 'immediate'),
    assign_all = coalesce((_quiz->>'assign_all')::boolean, true),
    updated_at = now()
  where id = qid;

  delete from public.quiz_assignees where quiz_id = qid;
  if jsonb_typeof(_quiz->'assignees') = 'array' then
    for s in select (x #>> '{}')::uuid from jsonb_array_elements(_quiz->'assignees') x loop
      if not exists (select 1 from public.circle_members m where m.circle_id = nullif(_quiz->>'circle_id', '')::uuid and m.student_id = s and m.status = 'active') then
        raise exception 'Every selected student must be an active member of the circle.';
      end if;
      insert into public.quiz_assignees (quiz_id, student_id) values (qid, s) on conflict do nothing;
    end loop;
  end if;

  delete from public.quiz_questions where quiz_id = qid;
  for q in select * from jsonb_array_elements(coalesce(_quiz->'questions', '[]'::jsonb)) loop
    i := i + 1;
    kind := coalesce(q->>'kind', 'mcq');
    if kind not in ('mcq', 'tf') then raise exception 'Question %: choose multiple choice or true/false.', i; end if;
    if char_length(btrim(coalesce(q->>'prompt', ''))) = 0 then raise exception 'Question % needs a question.', i; end if;
    opts := private.clean_options(kind, q->'options');
    ci := coalesce(nullif(q->>'correct_index', '')::int, -1);
    if ci < 0 or ci >= jsonb_array_length(opts) then raise exception 'Question %: mark the correct answer.', i; end if;
    pts := coalesce(nullif(q->>'points', '')::numeric, 1);
    if pts <= 0 or pts > 100 then raise exception 'Question %: points must be between 0.5 and 100.', i; end if;
    insert into public.quiz_questions (quiz_id, position, kind, prompt, options, correct_index, points, explanation, ai_generated, reviewed)
    values (qid, i, kind, left(btrim(q->>'prompt'), 1000), opts, ci, pts, left(coalesce(q->>'explanation', ''), 1000),
            coalesce((q->>'ai_generated')::boolean, false),
            case when coalesce((q->>'ai_generated')::boolean, false) then coalesce((q->>'reviewed')::boolean, false) else true end);
  end loop;
  return qid;
end $$;

create or replace function public.publish_quiz(_quiz uuid, _publish_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.quizzes; n int;
begin
  select * into q from public.quizzes where id = _quiz and tutor_id = (select auth.uid()) for update;
  if not found then raise exception 'Quiz not found.'; end if;
  if q.status <> 'draft' then raise exception 'This quiz is already published.'; end if;
  if q.circle_id is null or not exists (select 1 from public.study_circles c where c.id = q.circle_id and c.tutor_id = q.tutor_id) then
    raise exception 'Choose one of your Study Circles before publishing.';
  end if;
  select count(*) into n from public.quiz_questions where quiz_id = _quiz;
  if n = 0 then raise exception 'Add at least one question.'; end if;
  if exists (select 1 from public.quiz_questions where quiz_id = _quiz and not reviewed) then
    raise exception 'Check every AI-generated question (tick "I checked this question") before publishing.';
  end if;
  if not q.assign_all and not exists (select 1 from public.quiz_assignees where quiz_id = _quiz) then raise exception 'Choose at least one student.'; end if;
  if q.due_at is not null and q.due_at <= greatest(now(), coalesce(_publish_at, now())) then raise exception 'The deadline must be after the publish time.'; end if;
  if _publish_at is not null and _publish_at < now() - interval '5 minutes' then raise exception 'The publish time is in the past.'; end if;
  update public.quizzes set status = 'published', published_at = now(), publish_at = _publish_at, updated_at = now() where id = _quiz;
  perform private.quiz_announce(_quiz);
end $$;

create or replace function public.unpublish_quiz(_quiz uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id where q.id = _quiz) then
    raise exception 'Students have already started this quiz. Close it instead.';
  end if;
  update public.quizzes set status = 'draft', published_at = null, publish_at = null, updated_at = now()
  where id = _quiz and tutor_id = (select auth.uid()) and status = 'published';
  if not found then raise exception 'Quiz not found.'; end if;
end $$;

create or replace function public.close_quiz(_quiz uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.quizzes set status = 'closed', updated_at = now() where id = _quiz and tutor_id = (select auth.uid()) and status = 'published';
  if not found then raise exception 'Quiz not found.'; end if;
end $$;

create or replace function public.delete_quiz(_quiz uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.quiz_attempts where quiz_id = _quiz and submitted_at is not null) then
    raise exception 'This quiz has grades. Close it instead so the gradebook keeps them.';
  end if;
  delete from public.quizzes where id = _quiz and tutor_id = (select auth.uid());
  if not found then raise exception 'Quiz not found.'; end if;
end $$;

create or replace function public.release_results(_quiz uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  update public.quizzes set results_released_at = coalesce(results_released_at, now()), updated_at = now()
  where id = _quiz and tutor_id = (select auth.uid()) and status <> 'draft';
  if not found then raise exception 'Quiz not found.'; end if;
  for r in select distinct student_id from public.quiz_attempts where quiz_id = _quiz and submitted_at is not null loop
    perform private.notify_grade(_quiz, r.student_id);
  end loop;
end $$;

-- ---------------------------------------------------------------- notifications
create or replace function private.quiz_announce(_quiz uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.quizzes; r record;
begin
  select * into q from public.quizzes where id = _quiz;
  if not found or not private.quiz_open(q) then return; end if;
  for r in select m.student_id from public.circle_members m where m.circle_id = q.circle_id and m.status = 'active' loop
    if private.quiz_assigned(q, r.student_id) then
      perform private.notify(r.student_id, 'quiz', 'New quiz: ' || left(q.title, 80),
        coalesce('Due ' || to_char(q.due_at at time zone 'UTC', 'Mon DD, HH24:MI') || ' UTC', 'No deadline') || coalesce(' · ' || q.time_limit_minutes || ' min', ''),
        '#student/quizzes', null, 'quiz-new-' || _quiz || '-' || r.student_id);
    end if;
  end loop;
end $$;

create or replace function private.notify_grade(_quiz uuid, _student uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.quizzes; best record; msg text;
begin
  select * into q from public.quizzes where id = _quiz;
  if not found or not private.results_released(q) then return; end if;
  select percent, passed into best from public.quiz_attempts where quiz_id = _quiz and student_id = _student and submitted_at is not null order by percent desc nulls last limit 1;
  if not found then return; end if;
  msg := best.percent || '%' || case when best.passed then ' · passed' else ' · not passed yet' end;
  perform private.notify(_student, 'grade', 'Quiz result: ' || left(q.title, 80), msg, '#student/grades', null, 'grade-' || _quiz || '-' || _student);
  perform private.notify_parents(_student, 'grade', private.first_name(_student) || '''s quiz result: ' || left(q.title, 60), msg, '#parent/grades', 'grade-' || _quiz || '-' || _student);
end $$;

revoke execute on function private.quiz_announce(uuid), private.notify_grade(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.save_quiz(jsonb), public.publish_quiz(uuid, timestamptz), public.unpublish_quiz(uuid), public.close_quiz(uuid),
  public.delete_quiz(uuid), public.release_results(uuid) from public, anon;
grant execute on function public.save_quiz(jsonb), public.publish_quiz(uuid, timestamptz), public.unpublish_quiz(uuid), public.close_quiz(uuid),
  public.delete_quiz(uuid), public.release_results(uuid) to authenticated;

-- ---------------------------------------------------------------- grading
create or replace function private.grade_attempt(_attempt uuid, _auto boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.quiz_attempts; q public.quizzes; sc numeric := 0; mx numeric := 0; r record;
begin
  select * into a from public.quiz_attempts where id = _attempt for update;
  if not found or a.submitted_at is not null then return; end if;
  select * into q from public.quizzes where id = a.quiz_id;
  for r in select id, correct_index, points from public.quiz_questions where quiz_id = a.quiz_id loop
    mx := mx + r.points;
    if (a.answers ->> r.id::text) is not null and (a.answers ->> r.id::text) ~ '^[0-9]$' and (a.answers ->> r.id::text)::int = r.correct_index then
      sc := sc + r.points;
    end if;
  end loop;
  update public.quiz_attempts set submitted_at = now(), auto_submitted = _auto, score = sc, max_score = mx,
    percent = case when mx > 0 then round(100 * sc / mx, 1) else 0 end,
    passed = (case when mx > 0 then round(100 * sc / mx, 1) else 0 end) >= q.pass_percent
  where id = _attempt;
  perform private.notify(q.tutor_id, 'quiz_submitted', 'Quiz submitted: ' || left(q.title, 80), private.first_name(a.student_id) || ' finished attempt ' || a.attempt_no || '.',
    '#tutor/quizzes', null, 'quiz-sub-' || q.id || '-' || to_char(now(), 'YYYYMMDDHH24'));
  if q.results_visibility = 'immediate' or q.results_released_at is not null then
    perform private.notify_grade(q.id, a.student_id);
  end if;
end $$;
revoke execute on function private.grade_attempt(uuid, boolean) from public, anon, authenticated;

-- Keep only answers to this attempt's questions, as option numbers.
create or replace function private.clean_answers(_a public.quiz_attempts, _answers jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare out jsonb := '{}'::jsonb; qid uuid; v text;
begin
  if _answers is null or jsonb_typeof(_answers) <> 'object' then return _a.answers; end if;
  foreach qid in array _a.question_order loop
    v := _answers ->> qid::text;
    if v ~ '^[0-5]$' then out := out || jsonb_build_object(qid::text, v::int); end if;
  end loop;
  return out;
end $$;

-- ---------------------------------------------------------------- students
create or replace function public.start_quiz(_quiz uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); q public.quizzes; a public.quiz_attempts; used int; ord uuid[];
begin
  select * into q from public.quizzes where id = _quiz;
  if not found or not private.quiz_assigned(q, uid) or not private.quiz_visible(q) then raise exception 'Quiz not found.' using errcode = '42501'; end if;
  select * into a from public.quiz_attempts where quiz_id = _quiz and student_id = uid and submitted_at is null;
  if found and a.expires_at is not null and a.expires_at < now() then
    perform private.grade_attempt(a.id, true);
    a := null;
  end if;
  if a.id is null then
    if not private.quiz_open(q) then raise exception 'This quiz is closed.'; end if;
    select count(*) into used from public.quiz_attempts where quiz_id = _quiz and student_id = uid;
    if used >= q.max_attempts then raise exception 'You have used all your attempts for this quiz.'; end if;
    select array_agg(id order by case when q.shuffle_questions then random() else position end) into ord from public.quiz_questions where quiz_id = _quiz;
    insert into public.quiz_attempts (quiz_id, student_id, attempt_no, question_order, expires_at)
    values (_quiz, uid, used + 1, ord,
            case when q.time_limit_minutes is null then q.due_at else least(now() + make_interval(mins => q.time_limit_minutes), coalesce(q.due_at, 'infinity'::timestamptz)) end)
    returning * into a;
  end if;
  return jsonb_build_object('attempt_id', a.id, 'attempt_no', a.attempt_no, 'max_attempts', q.max_attempts, 'expires_at', a.expires_at,
    'title', q.title, 'subject', q.subject, 'instructions', q.instructions, 'time_limit_minutes', q.time_limit_minutes, 'pass_percent', q.pass_percent,
    'has_ai', exists (select 1 from public.quiz_questions where quiz_id = _quiz and ai_generated),
    'answers', a.answers,
    -- No correct answers or explanations here.
    'questions', (select jsonb_agg(jsonb_build_object('id', qq.id, 'kind', qq.kind, 'prompt', qq.prompt, 'options', qq.options, 'points', qq.points) order by o.n)
                  from unnest(a.question_order) with ordinality o(qid, n) join public.quiz_questions qq on qq.id = o.qid));
end $$;

create or replace function public.save_answers(_attempt uuid, _answers jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.quiz_attempts;
begin
  select * into a from public.quiz_attempts where id = _attempt and student_id = (select auth.uid()) for update;
  if not found then raise exception 'Attempt not found.'; end if;
  if a.submitted_at is not null then raise exception 'This attempt was already submitted.'; end if;
  if a.expires_at is not null and a.expires_at < now() - interval '1 minute' then raise exception 'Time is up.'; end if;
  update public.quiz_attempts set answers = private.clean_answers(a, _answers) where id = _attempt;
end $$;

create or replace function public.submit_quiz(_attempt uuid, _answers jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare a public.quiz_attempts; late boolean;
begin
  select * into a from public.quiz_attempts where id = _attempt and student_id = (select auth.uid()) for update;
  if not found then raise exception 'Attempt not found.'; end if;
  if a.submitted_at is null then
    late := a.expires_at is not null and a.expires_at < now() - interval '2 minutes';
    if not late then update public.quiz_attempts set answers = private.clean_answers(a, _answers) where id = _attempt; end if;
    perform private.grade_attempt(_attempt, late);
  end if;
  return public.quiz_result(_attempt);
end $$;

-- Result of one attempt: the student, their linked parents, or the quiz's professional.
create or replace function public.quiz_result(_attempt uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); a public.quiz_attempts; q public.quizzes; tutor boolean; rel boolean; base jsonb;
begin
  select * into a from public.quiz_attempts where id = _attempt;
  if not found then raise exception 'Result not found.'; end if;
  select * into q from public.quizzes where id = a.quiz_id;
  tutor := q.tutor_id = uid;
  if not (tutor or a.student_id = uid or private.is_parent_of(a.student_id)) then raise exception 'Result not found.' using errcode = '42501'; end if;
  rel := tutor or private.results_released(q);
  base := jsonb_build_object('attempt_id', a.id, 'quiz_id', q.id, 'title', q.title, 'subject', q.subject, 'attempt_no', a.attempt_no,
    'submitted_at', a.submitted_at, 'auto_submitted', a.auto_submitted, 'released', rel, 'pass_percent', q.pass_percent,
    'student', (select full_name from public.profiles where id = a.student_id));
  if a.submitted_at is null or not rel then return base; end if;
  base := base || jsonb_build_object('score', a.score, 'max_score', a.max_score, 'percent', a.percent, 'passed', a.passed);
  if tutor or q.show_answers then
    base := base || jsonb_build_object('show_answers', true, 'questions', (
      select jsonb_agg(jsonb_build_object('prompt', qq.prompt, 'kind', qq.kind, 'options', qq.options, 'points', qq.points,
        'chosen', (a.answers ->> qq.id::text)::int, 'correct_index', qq.correct_index,
        'is_correct', (a.answers ->> qq.id::text)::int = qq.correct_index, 'ai_generated', qq.ai_generated,
        'explanation', case when tutor or q.show_explanations then nullif(qq.explanation, '') end) order by o.n)
      from unnest(a.question_order) with ordinality o(qid, n) join public.quiz_questions qq on qq.id = o.qid));
  end if;
  return base;
end $$;

-- Quizzes for a student (themselves, or a linked parent looking at a child).
create or replace function public.student_quizzes(_student uuid default null)
returns table (quiz_id uuid, title text, subject text, tutor text, circle text, due_at timestamptz, time_limit_minutes int, max_attempts int,
               attempts_used int, open_attempt uuid, state text, released boolean, best_percent numeric, passed boolean, last_attempt uuid,
               pass_percent int, question_count int)
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := coalesce(_student, (select auth.uid()));
begin
  if sid <> (select auth.uid()) and not private.is_parent_of(sid) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return query
  select q.id, q.title, q.subject, t.full_name, c.name, q.due_at, q.time_limit_minutes, q.max_attempts,
    (select count(*)::int from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid),
    (select x.id from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is null and (x.expires_at is null or x.expires_at > now())),
    case
      when exists (select 1 from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is null and (x.expires_at is null or x.expires_at > now())) then 'in_progress'
      when private.quiz_open(q) and (select count(*) from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid) < q.max_attempts
        and not exists (select 1 from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is not null) then 'available'
      when private.quiz_open(q) and (select count(*) from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid) < q.max_attempts then 'retake'
      when exists (select 1 from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is not null) then 'submitted'
      else 'missed' end,
    private.results_released(q),
    case when private.results_released(q) then (select max(x.percent) from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is not null) end,
    case when private.results_released(q) then (select bool_or(x.passed) from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is not null) end,
    (select x.id from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid and x.submitted_at is not null order by x.submitted_at desc limit 1),
    q.pass_percent,
    (select count(*)::int from public.quiz_questions qq where qq.quiz_id = q.id)
  from public.quizzes q join public.profiles t on t.id = q.tutor_id left join public.study_circles c on c.id = q.circle_id
  where private.quiz_visible(q) and (private.quiz_assigned(q, sid) or exists (select 1 from public.quiz_attempts x where x.quiz_id = q.id and x.student_id = sid))
  order by coalesce(q.due_at, 'infinity'::timestamptz), q.published_at desc;
end $$;

-- Gradebook: released results only, for the student or a linked parent.
create or replace function public.gradebook(_student uuid default null)
returns table (attempt_id uuid, quiz_id uuid, title text, subject text, tutor text, attempt_no int, submitted_at timestamptz, percent numeric, passed boolean, pass_percent int)
language plpgsql stable security definer set search_path = '' as $$
declare sid uuid := coalesce(_student, (select auth.uid()));
begin
  if sid <> (select auth.uid()) and not private.is_parent_of(sid) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return query
  select a.id, q.id, q.title, q.subject, t.full_name, a.attempt_no, a.submitted_at, a.percent, a.passed, q.pass_percent
  from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id join public.profiles t on t.id = q.tutor_id
  where a.student_id = sid and a.submitted_at is not null and private.results_released(q)
  order by a.submitted_at desc limit 500;
end $$;

-- ---------------------------------------------------------------- professional: results and analytics
create or replace function public.quiz_overview()
returns table (id uuid, title text, subject text, status text, source text, circle text, publish_at timestamptz, published_at timestamptz, due_at timestamptz,
               questions int, ai_unreviewed int, assigned int, submitted int, avg_percent numeric, results_visibility text, released boolean, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select q.id, q.title, q.subject, q.status, q.source, c.name, q.publish_at, q.published_at, q.due_at,
    (select count(*)::int from public.quiz_questions x where x.quiz_id = q.id),
    (select count(*)::int from public.quiz_questions x where x.quiz_id = q.id and not x.reviewed),
    (select count(*)::int from public.circle_members m where m.circle_id = q.circle_id and m.status = 'active'
       and (q.assign_all or exists (select 1 from public.quiz_assignees a where a.quiz_id = q.id and a.student_id = m.student_id))),
    (select count(distinct a.student_id)::int from public.quiz_attempts a where a.quiz_id = q.id and a.submitted_at is not null),
    (select round(avg(b.best), 1) from (select max(a.percent) best from public.quiz_attempts a where a.quiz_id = q.id and a.submitted_at is not null group by a.student_id) b),
    q.results_visibility, private.results_released(q), q.updated_at
  from public.quizzes q left join public.study_circles c on c.id = q.circle_id
  where q.tutor_id = (select auth.uid())
  order by q.updated_at desc limit 300;
$$;

create or replace function public.quiz_analytics(_quiz uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare q public.quizzes;
begin
  select * into q from public.quizzes where id = _quiz and tutor_id = (select auth.uid());
  if not found then raise exception 'Quiz not found.'; end if;
  return jsonb_build_object(
    'quiz', jsonb_build_object('id', q.id, 'title', q.title, 'subject', q.subject, 'status', q.status, 'pass_percent', q.pass_percent,
      'results_visibility', q.results_visibility, 'released', private.results_released(q), 'due_at', q.due_at),
    'students', coalesce((select jsonb_agg(jsonb_build_object('student_id', m.student_id, 'name', p.full_name,
        'attempts', (select count(*) from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id and a.submitted_at is not null),
        'best', (select max(a.percent) from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id and a.submitted_at is not null),
        'passed', (select bool_or(a.passed) from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id and a.submitted_at is not null),
        'last_attempt', (select a.id from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id and a.submitted_at is not null order by a.percent desc limit 1),
        'submitted_at', (select max(a.submitted_at) from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id)) order by p.full_name)
      from public.circle_members m join public.profiles p on p.id = m.student_id
      where m.circle_id = q.circle_id and (m.status = 'active' or exists (select 1 from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id))
        and (q.assign_all or exists (select 1 from public.quiz_assignees x where x.quiz_id = q.id and x.student_id = m.student_id)
             or exists (select 1 from public.quiz_attempts a where a.quiz_id = q.id and a.student_id = m.student_id))), '[]'::jsonb),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', qq.id, 'position', qq.position, 'prompt', qq.prompt, 'points', qq.points,
        'answered', (select count(*) from public.quiz_attempts a where a.quiz_id = q.id and a.submitted_at is not null and a.answers ? qq.id::text),
        'correct', (select count(*) from public.quiz_attempts a where a.quiz_id = q.id and a.submitted_at is not null and (a.answers ->> qq.id::text)::int = qq.correct_index),
        'attempts', (select count(*) from public.quiz_attempts a where a.quiz_id = q.id and a.submitted_at is not null)) order by qq.position)
      from public.quiz_questions qq where qq.quiz_id = q.id), '[]'::jsonb));
end $$;

-- Every result for the professional's quizzes (released or not), for the gradebook and trends.
create or replace function public.tutor_gradebook()
returns table (student_id uuid, student text, quiz_id uuid, title text, subject text, submitted_at timestamptz, best_percent numeric, passed boolean, attempts int)
language sql stable security definer set search_path = '' as $$
  select a.student_id, p.full_name, q.id, q.title, q.subject, max(a.submitted_at), max(a.percent), bool_or(a.passed), count(*)::int
  from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id join public.profiles p on p.id = a.student_id
  where q.tutor_id = (select auth.uid()) and a.submitted_at is not null
  group by a.student_id, p.full_name, q.id, q.title, q.subject
  order by max(a.submitted_at) desc limit 2000;
$$;

-- ---------------------------------------------------------------- AI generator gate
create or replace function public.ai_quiz_begin()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.platform_settings; n int;
begin
  if uid is null or not public.is_active_user() then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  if not public.has_role('tutor') then return jsonb_build_object('ok', false, 'reason', 'role'); end if;
  select * into s from public.platform_settings where id;
  if not s.ai_tutor_enabled then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  insert into public.ai_usage (user_id, day, count) values (uid, current_date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1 where public.ai_usage.count < s.ai_daily_limit
  returning count into n;
  if n is null then return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', s.ai_daily_limit); end if;
  return jsonb_build_object('ok', true, 'remaining', s.ai_daily_limit - n);
end $$;

-- ---------------------------------------------------------------- background jobs
create or replace function private.quiz_jobs()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  -- Scheduled quizzes that just opened.
  for r in select id from public.quizzes where status = 'published' and publish_at is not null and publish_at <= now() and publish_at > now() - interval '1 day' loop
    perform private.quiz_announce(r.id);
  end loop;
  -- Time ran out: grade with the saved answers.
  for r in select id from public.quiz_attempts where submitted_at is null and expires_at is not null and expires_at < now() - interval '2 minutes' loop
    perform private.grade_attempt(r.id, true);
  end loop;
  -- Results released at the deadline.
  for r in select distinct a.quiz_id, a.student_id from public.quiz_attempts a join public.quizzes q on q.id = a.quiz_id
           where q.results_visibility = 'after_due' and q.due_at <= now() and q.due_at > now() - interval '1 day' and a.submitted_at is not null loop
    perform private.notify_grade(r.quiz_id, r.student_id);
  end loop;
end $$;
revoke execute on function private.quiz_jobs() from public, anon, authenticated;
select cron.schedule('ssc-quiz-jobs', '*/5 * * * *', 'select private.quiz_jobs()');

revoke execute on function private.quiz_assigned(public.quizzes, uuid), private.clean_answers(public.quiz_attempts, jsonb) from public, anon, authenticated;
revoke execute on function public.start_quiz(uuid), public.save_answers(uuid, jsonb), public.submit_quiz(uuid, jsonb), public.quiz_result(uuid),
  public.student_quizzes(uuid), public.gradebook(uuid), public.quiz_overview(), public.quiz_analytics(uuid), public.tutor_gradebook(), public.ai_quiz_begin() from public, anon;
grant execute on function public.start_quiz(uuid), public.save_answers(uuid, jsonb), public.submit_quiz(uuid, jsonb), public.quiz_result(uuid),
  public.student_quizzes(uuid), public.gradebook(uuid), public.quiz_overview(), public.quiz_analytics(uuid), public.tutor_gradebook(), public.ai_quiz_begin() to authenticated;
