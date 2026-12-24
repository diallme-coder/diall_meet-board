-- Tests for migration 0016 (Teaching Studio). Rolled back by the final RAISE.
do $$
declare
  res jsonb := '[]'::jsonb;
  tu uuid := gen_random_uuid(); tu2 uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  pa uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  cid uuid; cid2 uuid; lid uuid; pid uuid; pid2 uuid; rid uuid; j jsonb; ok boolean; n int; rv int; t text;
  good jsonb;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (tu2, 'zz-' || tu2 || '@test.local', '{"full_name":"Theo Tutor"}', 'authenticated', 'authenticated', now()),
    (s1, 'zz-' || s1 || '@test.local', '{"full_name":"Sam Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (s2, 'zz-' || s2 || '@test.local', '{"full_name":"Sia Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now()),
    (other, 'zz-' || other || '@test.local', '{"full_name":"Olly Other","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (tu, 'tutor'), (tu2, 'tutor'), (s1, 'student'), (s2, 'student'), (other, 'student'), (pa, 'parent') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id) values (pa, s1);
  insert into public.study_circles (name, subject, tutor_id, created_by) values ('Algebra I', 'Math', tu, tu) returning id into cid;
  insert into public.study_circles (name, subject, tutor_id, created_by) values ('Other circle', 'Math', tu2, tu2) returning id into cid2;
  insert into public.circle_members (circle_id, student_id, status) values (cid, s1, 'active'), (cid, s2, 'active');

  good := '{"sections":[{"id":"s1","title":"Warm-up","blocks":[
    {"id":"b1","type":"text","html":"<p>Solve <b>x</b> squared.</p>"},
    {"id":"b2","type":"math","tex":"x^2+5x+6=0"},
    {"id":"b3","type":"question","kind":"mcq","prompt":"Roots?","options":["-2 and -3","2 and 3"],"correct":0,"explanation":"Factor it."},
    {"id":"b4","type":"note","text":"Remind them about signs."}]}]}';

  -- Tutor creates a lesson; a student cannot
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  insert into public.studio_lessons (title) values ('Untitled lesson') returning id, rev into lid, rv;
  res := res || jsonb_build_object('t', 'a tutor can create a lesson', 'ok', lid is not null);
  begin update public.studio_lessons set title = 'x' where id = lid; ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'lessons can only be changed through the save function', 'ok', ok);
  j := public.studio_validate(lid, null);
  res := res || jsonb_build_object('t', 'an empty lesson cannot be published', 'ok', jsonb_array_length(j -> 'errors') >= 2);
  begin perform public.studio_save_lesson(lid, '{"content":{"sections":[{"id":"a","title":"x","blocks":[{"id":"q","type":"text","html":"<script>alert(1)</script>"}]}]}}', rv); ok := false;
  exception when others then ok := sqlerrm like '%could run in a browser%'; end;
  res := res || jsonb_build_object('t', 'script in lesson content is refused', 'ok', ok);
  begin perform public.studio_save_lesson(lid, '{"content":{"sections":[{"id":"a","title":"x","blocks":[{"id":"q","type":"text","html":"<img src=x onerror=alert(1)>"}]}]}}', rv); ok := false;
  exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'event-handler attributes are refused', 'ok', ok);
  j := public.studio_save_lesson(lid, jsonb_build_object('title', 'Quadratics', 'grade', '9', 'objectives', '["Factor quadratics"]'::jsonb, 'content', good), rv);
  rv := (j ->> 'rev')::int;
  res := res || jsonb_build_object('t', 'saving bumps the revision and keeps a version', 'ok', rv = 2 and (j ->> 'version')::int = 1);
  begin perform public.studio_save_lesson(lid, '{"title":"Stale"}', 1); ok := false; exception when others then ok := sqlerrm like '%another window%'; end;
  res := res || jsonb_build_object('t', 'a save from an out-of-date window is refused', 'ok', ok);
  j := public.studio_save_lesson(lid, '{"content":{"sections":[{"id":"s1","title":"Warm-up","blocks":[{"id":"b9","type":"text","html":"<p>AI text</p>","ai":true,"reviewed":false}]}]}}', rv, 'ai');
  rv := (j ->> 'rev')::int;
  j := public.studio_validate(lid, null);
  res := res || jsonb_build_object('t', 'unreviewed AI content blocks publishing', 'ok', (j -> 'errors')::text like '%written by AI%');
  j := public.studio_restore_version(lid, 1, rv); rv := (j ->> 'rev')::int;
  select count(*) into n from public.studio_lessons where id = lid and content -> 'sections' -> 0 -> 'blocks' -> 2 ->> 'id' = 'b3';
  res := res || jsonb_build_object('t', 'restoring an earlier version brings its content back', 'ok', n = 1);
  j := public.studio_validate(lid, jsonb_build_object('circle_id', cid2));
  res := res || jsonb_build_object('t', 'cannot publish to another tutor''s circle', 'ok', (j -> 'errors')::text like '%your Study Circles%');
  j := public.studio_validate(lid, jsonb_build_object('circle_id', cid, 'audience', 'selected', 'student_ids', jsonb_build_array(other)));
  res := res || jsonb_build_object('t', 'cannot choose students outside the circle', 'ok', (j -> 'errors')::text like '%active members%');
  begin perform public.studio_publish(lid, jsonb_build_object('circle_id', cid2)); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'publish refuses invalid audiences on the server', 'ok', ok);
  pid := public.studio_publish(lid, jsonb_build_object('circle_id', cid, 'audience', 'all'));
  reset role;

  -- What students get
  select content::text into t from public.studio_publications where id = pid;
  res := res || jsonb_build_object('t', 'published content has no answers, explanations or tutor notes', 'ok',
    t not like '%"correct"%' and t not like '%Factor it%' and t not like '%Remind them%' and t like '%Roots?%');
  select count(*) into n from public.notifications where dedupe_key = 'les:' || pid || ':1' and user_id in (s1, s2, pa);
  res := res || jsonb_build_object('t', 'students and the parent are notified', 'ok', n = 3);

  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_lessons;
  res := res || jsonb_build_object('t', 'students never see tutor drafts', 'ok', n = 0);
  select count(*) into n from public.studio_lesson_versions;
  res := res || jsonb_build_object('t', 'students never see version history', 'ok', n = 0);
  select count(*) into n from public.studio_publications where id = pid;
  res := res || jsonb_build_object('t', 'a student in the circle sees the published lesson', 'ok', n = 1);
  begin perform 1 from private.studio_answer_keys limit 1; ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'students cannot read answer keys', 'ok', ok);
  j := public.studio_answer(pid, 'b3', 1);
  res := res || jsonb_build_object('t', 'a wrong answer is marked wrong and the explanation is given', 'ok', not (j ->> 'correct')::boolean and j ->> 'explanation' = 'Factor it.');
  j := public.studio_answer(pid, 'b3', 0);
  res := res || jsonb_build_object('t', 'a second try is practice only', 'ok', (j ->> 'correct')::boolean and not (j ->> 'first')::boolean);
  perform public.studio_complete(pid, true);
  select count(*) into n from public.studio_my_lessons() where id = pid and answered = 1 and correct = 0 and questions = 1 and completed_at is not null;
  res := res || jsonb_build_object('t', 'the student''s lesson list shows their progress', 'ok', n = 1);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_my_lessons() where id = pid and child_id = s1 and completed_at is not null;
  res := res || jsonb_build_object('t', 'the parent sees the child''s lesson and progress', 'ok', n = 1);
  begin perform public.studio_answer(pid, 'b3', 0); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents can view but not answer', 'ok', ok);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_publications;
  res := res || jsonb_build_object('t', 'a student outside the circle sees nothing', 'ok', n = 0);
  begin perform public.studio_open(pid); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'and cannot open it by id', 'ok', ok);
  begin insert into public.studio_lessons (title) values ('Mine'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'students cannot create lessons', 'ok', ok);
  j := public.studio_ai_begin('lesson', 100);
  res := res || jsonb_build_object('t', 'students cannot use lesson-preparation AI', 'ok', j ->> 'reason' = 'role');
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', tu2, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.studio_progress_report(pid); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'another tutor cannot see the progress report', 'ok', ok);
  begin perform public.studio_unpublish(pid); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'another tutor cannot unpublish it', 'ok', ok);
  select count(*) into n from public.studio_lessons;
  res := res || jsonb_build_object('t', 'another tutor cannot see the drafts', 'ok', n = 0);
  reset role;

  -- Tutor: progress, chosen students, update, schedule, unpublish
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_progress_report(pid);
  res := res || jsonb_build_object('t', 'progress report lists everyone the lesson is for', 'ok', n = 2);
  perform public.studio_update_publication(pid, jsonb_build_object('audience', 'selected', 'student_ids', jsonb_build_array(s2)), true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_publications where id = pid;
  res := res || jsonb_build_object('t', 'a student left out of the chosen students loses access', 'ok', n = 0);
  reset role;
  select count(*) into n from public.notifications where dedupe_key = 'les:' || pid || ':2' and user_id = s2 and title like 'Lesson updated%';
  res := res || jsonb_build_object('t', 'an update tells the students again', 'ok', n = 1);
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.studio_unpublish(pid);
  pid2 := public.studio_publish(lid, jsonb_build_object('circle_id', cid, 'publish_at', now() + interval '2 days'));
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_publications where id in (pid, pid2);
  res := res || jsonb_build_object('t', 'unpublished and not-yet-scheduled lessons are hidden', 'ok', n = 0);
  begin perform public.studio_answer(pid, 'b3', 0); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'answers to an unpublished lesson are refused', 'ok', ok);
  reset role;
  update public.studio_publications set publish_at = now() - interval '1 minute' where id = pid2;
  perform private.studio_release();
  select count(*) into n from public.notifications where dedupe_key = 'les:' || pid2 || ':1' and user_id in (s1, s2);
  res := res || jsonb_build_object('t', 'scheduled lessons are released and announced', 'ok', n = 2 and (select status from public.studio_publications where id = pid2) = 'live');
  update public.studio_publications set available_until = now() - interval '1 second', available_from = now() - interval '1 day' where id = pid2;
  perform set_config('request.jwt.claims', json_build_object('sub', s2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.studio_publications where id = pid2;
  res := res || jsonb_build_object('t', 'a lesson past its end date is hidden', 'ok', n = 0);
  reset role;

  -- Resource library and file access
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  insert into public.studio_resources (name, kind, path, tags) values ('worksheet.pdf', 'pdf', tu || '/studio/r1/worksheet.pdf', '{algebra}') returning id into rid;
  begin insert into public.studio_resources (name, kind, path) values ('x.pdf', 'pdf', s1 || '/studio/x.pdf'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'library files must live in the tutor''s own folder', 'ok', ok);
  begin insert into public.studio_resources (name, kind, url) values ('bad', 'link', 'javascript:alert(1)'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'only https links can be saved', 'ok', ok);
  reset role;
  insert into storage.objects (bucket_id, name, owner) values ('materials', tu || '/studio/r1/worksheet.pdf', tu);
  perform set_config('request.jwt.claims', json_build_object('sub', s2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = tu || '/studio/r1/worksheet.pdf';
  res := res || jsonb_build_object('t', 'students cannot open a library file that isn''t published', 'ok', n = 0);
  select count(*) into n from public.studio_resources;
  res := res || jsonb_build_object('t', 'students cannot list the tutor''s library', 'ok', n = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  select rev into rv from public.studio_lessons where id = lid;
  perform public.studio_save_lesson(lid, jsonb_build_object('content', jsonb_set(good, '{sections,0,blocks}', (good #> '{sections,0,blocks}') || jsonb_build_array(jsonb_build_object('id', 'f1', 'type', 'file', 'resource_id', rid)))), rv);
  pid := public.studio_publish(lid, jsonb_build_object('circle_id', cid));
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s2, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = tu || '/studio/r1/worksheet.pdf';
  res := res || jsonb_build_object('t', 'once published, students in the lesson can open its file', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = tu || '/studio/r1/worksheet.pdf';
  res := res || jsonb_build_object('t', 'other students still cannot', 'ok', n = 0);
  reset role;

  -- AI limits
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.studio_ai_begin('lesson', 500);
  res := res || jsonb_build_object('t', 'tutors can use lesson-preparation AI', 'ok', (j ->> 'ok')::boolean);
  j := public.studio_ai_begin('lesson', 450000);
  res := res || jsonb_build_object('t', 'oversized AI requests are refused', 'ok', j ->> 'reason' = 'bad_request');
  reset role;
  -- 0017: notification links, archive, delete rules, table check
  select count(*) into n from public.notifications where user_id = s1 and kind = 'lesson' and link = '#student/learn';
  res := res || jsonb_build_object('t', 'students are notified with a link to Lesson materials', 'ok', n >= 1);
  select count(*) into n from public.notifications where user_id = pa and kind = 'lesson' and link = '#parent/learn';
  res := res || jsonb_build_object('t', 'parents are notified with a link to Lesson materials', 'ok', n >= 1);
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin delete from public.studio_lessons where id = lid; get diagnostics n = row_count; ok := n = 0; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'lessons cannot be deleted directly', 'ok', ok);
  begin perform public.studio_delete_lesson(lid); ok := false; exception when others then ok := sqlerrm like '%Unpublish it first%'; end;
  res := res || jsonb_build_object('t', 'a published lesson cannot be deleted', 'ok', ok);
  perform public.studio_archive_lesson(lid, true);
  select archived into ok from public.studio_lessons where id = lid;
  res := res || jsonb_build_object('t', 'a tutor can archive a lesson', 'ok', ok);
  begin insert into public.studio_lessons (title, content) values ('Bad', '{"sections":[{"id":"a","title":"x","blocks":[{"id":"q","type":"text","html":"<script>x</script>"}]}]}'); ok := false;
  exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'runnable content written straight into the table is refused', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu2, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.studio_archive_lesson(lid, false); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'another tutor cannot archive or delete it', 'ok', ok);
  reset role;
  select count(*) into n from public.audit_log where action = 'studio.publish' and target_id = pid;
  res := res || jsonb_build_object('t', 'publishing is audited', 'ok', n = 1);
  res := res || jsonb_build_object('t', 'audit chain still verifies', 'ok', private.audit_verify() is null);
  raise exception 'TEST_RESULTS %', res;
end $$;
