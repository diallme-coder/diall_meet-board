-- Tests for migration 0019 (Course Library). Rolled back by the final RAISE.
do $$
declare
  res jsonb := '[]'::jsonb;
  tu uuid := gen_random_uuid(); tu2 uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  pa uuid := gen_random_uuid(); other uuid := gen_random_uuid(); ad uuid := gen_random_uuid();
  cid uuid; lid uuid; qid uuid; pid uuid; aid uuid; j jsonb; ok boolean; n int; t text; rv int; c jsonb; arr jsonb; q record;
  cdoc jsonb;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (tu2, 'zz-' || tu2 || '@test.local', '{"full_name":"Theo Tutor"}', 'authenticated', 'authenticated', now()),
    (s1, 'zz-' || s1 || '@test.local', '{"full_name":"Sam Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (s2, 'zz-' || s2 || '@test.local', '{"full_name":"Sia Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now()),
    (other, 'zz-' || other || '@test.local', '{"full_name":"Olly Other","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (ad, 'zz-' || ad || '@test.local', '{"full_name":"Ada Admin"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (tu, 'tutor'), (tu2, 'tutor'), (s1, 'student'), (s2, 'student'), (other, 'student'), (pa, 'parent'), (ad, 'admin') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id) values (pa, s1);
  insert into public.study_circles (name, subject, tutor_id, created_by) values ('Fractions club', 'Math', tu, tu) returning id into cid;
  insert into public.circle_members (circle_id, student_id, status) values (cid, s1, 'active'), (cid, s2, 'active');

  -- A small catalogue course (the real one is seeded separately; this keeps the test independent).
  cdoc := '{"sections":[
    {"id":"s1","title":"Overview","blocks":[{"id":"b1","type":"objectives","items":["Add fractions"],"ai":true,"reviewed":false},
                                         {"id":"b2","type":"note","text":"Tutor notes: watch for adding denominators.","ai":true,"reviewed":false}]},
    {"id":"s2","title":"Learn","blocks":[{"id":"b3","type":"text","html":"<p>Add the numerators.</p>","ai":true,"reviewed":false}]},
    {"id":"s3","title":"Check your understanding (quiz)","blocks":[
      {"id":"b4","type":"question","kind":"mcq","prompt":"1/4 + 2/4 = ?","options":["3/8","3/4","1/2"],"correct":1,"explanation":"Add numerators, keep quarters.","ai":true,"reviewed":false},
      {"id":"b5","type":"question","kind":"tf","prompt":"You add the denominators too.","options":["True","False"],"correct":1,"explanation":"The parts stay the same size.","ai":true,"reviewed":false}]},
    {"id":"s4","title":"Homework","blocks":[{"id":"b6","type":"text","html":"<ol><li>2/5 + 1/5</li></ol>","ai":true,"reviewed":false},
                                          {"id":"b7","type":"note","text":"Homework answer key: 3/5","ai":true,"reviewed":false}]}]}';
  insert into public.library_courses (id, title, level, grade, subject, difficulty, description) values ('zz-test-course', 'Test fractions', 'elementary', '4', 'Mathematics', 'beginner', 'Test');
  insert into public.library_lessons (id, course_id, number, title, duration_min, difficulty, objectives, summary, content) values
    ('zz-test-course-01', 'zz-test-course', 1, 'Adding fractions', 45, 'beginner', '["Add fractions"]', 'Add like fractions', cdoc),
    ('zz-test-course-02', 'zz-test-course', 2, 'Subtracting fractions', 45, 'beginner', '["Subtract fractions"]', 'Subtract like fractions', cdoc);
  begin
    insert into public.library_lessons (id, course_id, number, title, difficulty, content) values ('zz-bad', 'zz-test-course', 9, 'Bad', 'beginner',
      '{"sections":[{"id":"a","title":"x","blocks":[{"id":"q","type":"text","html":"<script>x</script>"}]}]}');
    ok := false;
  exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'the catalogue refuses runnable content even from migrations', 'ok', ok);

  -- Who can read the catalogue
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.library_lessons where course_id = 'zz-test-course';
  res := res || jsonb_build_object('t', 'tutors can browse the library', 'ok', n = 2);
  select count(*) into n from public.library_lessons where search @@ plainto_tsquery('english', 'subtract');
  res := res || jsonb_build_object('t', 'lessons are searchable', 'ok', n >= 1);
  begin insert into public.library_courses (id, title, level, grade, subject, difficulty) values ('zz-x', 'x', 'adult', 'adult', 'x', 'beginner'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'tutors cannot change the catalogue', 'ok', ok);
  begin update public.library_lessons set title = 'hacked' where id = 'zz-test-course-01'; get diagnostics n = row_count; ok := n = 0; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'tutors cannot edit catalogue lessons', 'ok', ok);
  reset role;
  foreach t in array array[s1::text, pa::text, ad::text] loop
    perform set_config('request.jwt.claims', json_build_object('sub', t, 'role', 'authenticated')::text, true); set local role authenticated;
    select count(*) into n from public.library_lessons;
    if n <> 0 then res := res || jsonb_build_object('t', 'non-tutor reads library: ' || t, 'ok', false); end if;
    begin perform public.library_use('zz-test-course-01'); ok := false; exception when others then ok := true; end;
    if not ok then res := res || jsonb_build_object('t', 'non-tutor copies a lesson: ' || t, 'ok', false); end if;
    reset role;
  end loop;
  res := res || jsonb_build_object('t', 'students, parents and administrators cannot read lessons or answer keys', 'ok', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  begin select count(*) into n from public.library_lessons; ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'signed-out visitors cannot read the library', 'ok', ok);
  reset role;

  -- Copying into the Teaching Studio
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.library_use('zz-test-course-01', '{"results_visibility":"whenever"}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'an unknown results setting is refused', 'ok', ok);
  j := public.library_use('zz-test-course-01', '{"results_visibility":"manual"}');
  lid := (j ->> 'lesson_id')::uuid; qid := (j ->> 'quiz_id')::uuid;
  select count(*) into n from public.studio_lessons where id = lid and tutor_id = tu and library_lesson_id = 'zz-test-course-01' and grade = '4' and title = 'Adding fractions';
  res := res || jsonb_build_object('t', 'using a lesson makes the tutor''s own editable draft', 'ok', n = 1);
  select count(*) into n from public.studio_lesson_versions where lesson_id = lid and version = 1 and kind = 'ai';
  res := res || jsonb_build_object('t', 'the copy starts with a version in its history', 'ok', n = 1);
  j := public.studio_validate(lid, null);
  res := res || jsonb_build_object('t', 'a copy cannot be published until the tutor reviews the AI-written parts', 'ok', (j -> 'errors')::text like '%written by AI%');
  select count(*) into n from public.quizzes where id = qid and tutor_id = tu and lesson_id = lid and status = 'draft' and results_visibility = 'manual' and source = 'ai';
  res := res || jsonb_build_object('t', 'a graded quiz draft is made and linked to the lesson', 'ok', n = 1);
  select count(*) into n from public.quiz_questions where quiz_id = qid and ai_generated and not reviewed;
  res := res || jsonb_build_object('t', 'its questions need review too', 'ok', n = 2);
  reset role;
  update public.quizzes set circle_id = cid where id = qid; -- the tutor normally picks the circle in the quiz editor
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.publish_quiz(qid); ok := false; exception when others then ok := sqlerrm like '%Check every AI-generated question%'; end;
  res := res || jsonb_build_object('t', 'the quiz cannot be published before review', 'ok', ok);
  select l.duplicate into t from (select public.studio_duplicate_lesson(lid)::text as duplicate) l;
  res := res || jsonb_build_object('t', 'a copy can be duplicated like any lesson', 'ok', t is not null);
  arr := public.library_use_course('zz-test-course');
  res := res || jsonb_build_object('t', 'a whole course can be added at once', 'ok', jsonb_array_length(arr) = 2 and arr -> 0 ->> 'quiz_id' is null);
  select count(*) into n from public.library_my_copies() where library_lesson_id like 'zz-test-course-%';
  res := res || jsonb_build_object('t', 'the tutor sees which library lessons they''ve added', 'ok', n = 3);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', tu2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.library_my_copies();
  res := res || jsonb_build_object('t', 'another tutor cannot see those copies', 'ok', n = 0);
  select count(*) into n from public.studio_lessons where id = lid;
  res := res || jsonb_build_object('t', 'or open the copied draft', 'ok', n = 0);
  select count(*) into n from public.library_course_progress('zz-test-course');
  res := res || jsonb_build_object('t', 'or see its course progress', 'ok', n = 0);
  reset role;

  -- Review, publish, learn, quiz
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  select rev, content into rv, c from public.studio_lessons where id = lid;
  c := jsonb_build_object('sections', (select jsonb_agg(jsonb_set(s, '{blocks}', (select jsonb_agg(b || '{"reviewed":true}') from jsonb_array_elements(s -> 'blocks') b))) from jsonb_array_elements(c -> 'sections') s));
  perform public.studio_save_lesson(lid, jsonb_build_object('content', c), rv, 'manual');
  j := public.studio_validate(lid, jsonb_build_object('circle_id', cid));
  res := res || jsonb_build_object('t', 'once reviewed, the lesson passes the publishing checks', 'ok', jsonb_array_length(j -> 'errors') = 0);
  pid := public.studio_publish(lid, jsonb_build_object('circle_id', cid, 'audience', 'all'));
  reset role;
  select content::text into t from public.studio_publications where id = pid;
  res := res || jsonb_build_object('t', 'students get the lesson without answers, explanations, tutor notes or the homework key', 'ok',
    t not like '%"correct"%' and t not like '%Add numerators, keep quarters%' and t not like '%Tutor notes%' and t not like '%answer key%' and t like '%1/4 + 2/4%');
  update public.quiz_questions set reviewed = true where quiz_id = qid;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.publish_quiz(qid);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.library_lessons;
  res := res || jsonb_build_object('t', 'even with a published copy, students cannot read the library', 'ok', n = 0);
  j := public.studio_answer(pid, 'b4', 1);
  res := res || jsonb_build_object('t', 'in-lesson questions are checked on the server', 'ok', (j ->> 'correct')::boolean);
  perform public.studio_complete(pid, true);
  j := public.start_quiz(qid);
  aid := (j ->> 'attempt_id')::uuid;
  res := res || jsonb_build_object('t', 'the quiz a student starts carries no answers', 'ok', (j -> 'questions')::text not like '%correct%' and jsonb_array_length(j -> 'questions') = 2);
  reset role;
  -- The student can't read correct answers; the test builds them as the database owner, then submits as the student.
  -- Answer the multiple-choice question right and the true/false one wrong.
  select jsonb_object_agg(x.id::text, case when x.kind = 'tf' then 1 - x.correct_index else x.correct_index end) into c
    from (select qq.id, qq.kind, qq.correct_index from public.quiz_questions qq where qq.quiz_id = qid) x;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.submit_quiz(aid, c);
  res := res || jsonb_build_object('t', 'with results held back, the student sees no score yet', 'ok', not (j ->> 'released')::boolean and j -> 'score' is null);
  reset role;
  select score, max_score, percent into q from public.quiz_attempts where id = aid;
  res := res || jsonb_build_object('t', 'the quiz is graded automatically on the server', 'ok', q.score = 1 and q.max_score = 2 and q.percent = 50);
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.gradebook() where quiz_id = qid;
  res := res || jsonb_build_object('t', 'until the tutor releases results, the Gradebook doesn''t show the score', 'ok', n = 0);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  select * into q from public.library_course_progress('zz-test-course') where student_id = s1;
  res := res || jsonb_build_object('t', 'course progress shows lessons finished, answers and quiz results', 'ok',
    q.assigned = 1 and q.opened = 1 and q.completed = 1 and q.answered = 1 and q.correct = 1 and q.quiz_attempts = 1 and q.quiz_average = 50);
  select * into q from public.library_course_progress('zz-test-course') where student_id = s2;
  res := res || jsonb_build_object('t', 'students who haven''t started are listed too', 'ok', q.assigned = 1 and q.completed = 0 and q.quiz_attempts = 0);
  perform public.release_results(qid);
  reset role;
  select count(*) into n from public.notifications where user_id = pa and kind = 'grade';
  res := res || jsonb_build_object('t', 'when results are released, the linked parent is notified', 'ok', n >= 1);
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.quiz_result(aid);
  res := res || jsonb_build_object('t', 'after release the student sees the score and explanations', 'ok', (j ->> 'released')::boolean and (j ->> 'percent')::numeric = 50 and (j -> 'questions')::text like '%keep quarters%');
  select count(*) into n from public.gradebook() where quiz_id = qid and percent = 50;
  res := res || jsonb_build_object('t', 'after release the score is in the student''s Gradebook', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_publications where id = pid;
  res := res || jsonb_build_object('t', 'students outside the circle cannot see the published lesson', 'ok', n = 0);
  begin perform public.start_quiz(qid); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'or take its quiz', 'ok', ok);
  reset role;

  res := res || jsonb_build_object('t', 'audit chain still verifies', 'ok', private.audit_verify() is null);
  raise exception 'TEST_RESULTS %', res;
end $$;
