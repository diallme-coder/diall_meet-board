-- Live PDF sharing: who can join, open the PDF, write on the board, and read saved notes.
-- Run in the SQL editor; ends with TEST_RESULTS and rolls back.
do $$
declare
  res jsonb := '[]'::jsonb;
  tu uuid := gen_random_uuid(); tu2 uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid();
  other uuid := gen_random_uuid(); pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid();
  mid uuid; mid2 uuid; code text; code2 text; cid uuid; cid2 uuid; rid uuid; rid2 uuid; nid uuid; sid uuid; j jsonb; ok boolean; n int; fpath text;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (tu2, 'zz-' || tu2 || '@test.local', '{"full_name":"Theo Tutor"}', 'authenticated', 'authenticated', now()),
    (s1, 'zz-' || s1 || '@test.local', '{"full_name":"Sam Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (s2, 'zz-' || s2 || '@test.local', '{"full_name":"Sia Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (other, 'zz-' || other || '@test.local', '{"full_name":"Olly Other","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now()),
    (pb, 'zz-' || pb || '@test.local', '{"full_name":"Pip Parent"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (tu, 'tutor'), (tu2, 'tutor'), (s1, 'student'), (s2, 'student'), (other, 'student'), (pa, 'parent'), (pb, 'parent') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id) values (pa, s1), (pb, other);
  code := public.new_meeting_code(); code2 := public.new_meeting_code();
  insert into public.meetings (code, host_id, title, kind, access) values (code, tu, 'Algebra I', 'circle', 'invited') returning id into mid;
  insert into public.meetings (code, host_id, title, kind, access) values (code2, tu2, 'Other', 'circle', 'invited') returning id into mid2;
  insert into public.study_circles (name, subject, tutor_id, created_by, meeting_id) values ('Algebra I', 'Math', tu, tu, mid) returning id into cid;
  insert into public.study_circles (name, subject, tutor_id, created_by, meeting_id) values ('Other circle', 'Math', tu2, tu2, mid2) returning id into cid2;
  insert into public.circle_members (circle_id, student_id, status) values (cid, s1, 'active'), (cid, s2, 'active'), (cid2, other, 'active');
  fpath := tu || '/studio/r1/fractions.pdf';
  insert into public.studio_resources (owner_id, name, kind, path) values (tu, 'fractions.pdf', 'pdf', fpath) returning id into rid;
  insert into public.studio_resources (owner_id, name, kind, path) values (tu2, 'theirs.pdf', 'pdf', tu2 || '/studio/r2/theirs.pdf') returning id into rid2;
  insert into storage.objects (bucket_id, name, owner) values ('materials', fpath, tu);

  -- notes
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.teach_save_notes(null, jsonb_build_object('title', 'Fractions notes', 'resource_id', rid,
        'pages', '{"1":[{"id":"a1","by":"t","tool":"pen","color":"#0b1f3a","size":4,"points":[[1,1],[2,2]]}]}'::jsonb,
        'boards', '[{"id":"b1","title":"Board 1","strokes":[{"id":"t1","by":"t","tool":"math","color":"#0b1f3a","size":4,"tex":"\\frac{1}{2}","x":10,"y":10}]}]'::jsonb));
  nid := (j ->> 'id')::uuid;
  select count(*) into n from public.teach_notes where id = nid and file_path = fpath and file_name = 'fractions.pdf';
  res := res || jsonb_build_object('t', 'a tutor saves notes for their PDF, separately from the file', 'ok', n = 1);
  begin perform public.teach_save_notes(nid, '{"owner_id":"x"}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'unknown note fields are refused', 'ok', ok);
  begin perform public.teach_save_notes(nid, jsonb_build_object('pages', jsonb_build_object('1', jsonb_build_array(jsonb_build_object('id', 'x', 'tool', 'text', 'text', repeat('a', 400)))))); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'oversized annotations are refused', 'ok', ok);
  begin perform public.teach_save_notes(null, jsonb_build_object('resource_id', rid2)); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'notes cannot point at another tutor''s PDF', 'ok', ok);
  begin insert into public.teach_sessions (circle_id, meeting_id, title) values (cid, mid, 'x'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'sessions cannot be written directly', 'ok', ok);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.teach_save_notes(null, '{"title":"mine"}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'students cannot save teaching notes', 'ok', ok);
  select count(*) into n from public.teach_notes;
  res := res || jsonb_build_object('t', 'students cannot see unshared notes', 'ok', n = 0);
  begin perform public.teach_start(cid, rid); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'students cannot start a live session', 'ok', ok);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'before sharing, students cannot open the PDF', 'ok', n = 0);
  reset role;

  -- start
  perform set_config('request.jwt.claims', json_build_object('sub', tu2, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.teach_start(cid, rid2); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a tutor cannot share in another tutor''s circle', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.teach_start(cid, rid2); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a tutor cannot share another tutor''s PDF', 'ok', ok);
  begin perform public.teach_start(cid, rid, null, code2); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a tutor cannot use a meeting they don''t host', 'ok', ok);
  j := public.teach_start(cid, rid, nid); sid := (j ->> 'session')::uuid;
  res := res || jsonb_build_object('t', 'sharing starts in the circle''s meeting room', 'ok', j ->> 'code' = code);
  j := public.teach_session_for(code);
  res := res || jsonb_build_object('t', 'the tutor gets the session as host with their notes', 'ok', (j ->> 'host')::boolean and (j ->> 'notes_id')::uuid = nid);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.teach_session_for(code);
  res := res || jsonb_build_object('t', 'a circle student gets the live PDF, without writing rights', 'ok', j ->> 'file_path' = fpath and not (j ->> 'can_write')::boolean and j ->> 'notes_id' is null);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'while live, circle students can open the PDF', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'a student outside the circle gets nothing', 'ok', public.teach_session_for(code) is null);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'and cannot open the PDF', 'ok', n = 0);
  select count(*) into n from public.teach_sessions;
  res := res || jsonb_build_object('t', 'and cannot list sessions', 'ok', n = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.teach_session_for(code);
  res := res || jsonb_build_object('t', 'a parent of a circle student observes', 'ok', (j ->> 'observer')::boolean and not (j ->> 'can_write')::boolean);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'and can view the shared PDF', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pb, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'another parent gets nothing', 'ok', public.teach_session_for(code) is null);
  reset role;

  -- writing permissions
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.teach_grant(sid, s1, true); ok := false; exception when others then ok := sqlerrm like '%collaborative%'; end;
  res := res || jsonb_build_object('t', 'in tutor mode nobody else can be given the pen', 'ok', ok);
  perform public.teach_set_mode(sid, 'collab');
  perform public.teach_grant(sid, s1, true);
  begin perform public.teach_grant(sid, pa, true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot be given the pen', 'ok', ok);
  begin perform public.teach_grant(sid, other, true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'students outside the circle cannot be given the pen', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'a granted student can write', 'ok', (public.teach_session_for(code) ->> 'can_write')::boolean);
  begin perform public.teach_grant(sid, s2, true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'students cannot grant others', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s2, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'an ungranted student still cannot', 'ok', not (public.teach_session_for(code) ->> 'can_write')::boolean);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu2, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.teach_set_mode(sid, 'tutor'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'another tutor cannot change the mode', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.teach_grant(sid, s1, false);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'revoking takes the pen back at once', 'ok', not (public.teach_session_for(code) ->> 'can_write')::boolean);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.teach_grant(sid, s1, true); perform public.teach_set_mode(sid, 'tutor');
  reset role;
  select count(*) into n from public.teach_grants where session_id = sid and revoked_at is null;
  res := res || jsonb_build_object('t', 'back to tutor mode revokes every grant', 'ok', n = 0);
  select count(*) into n from public.audit_log where target_id = sid and action in ('teach.start', 'teach.mode', 'teach.grant', 'teach.revoke');
  res := res || jsonb_build_object('t', 'sharing, modes and permissions are audited', 'ok', n >= 6);

  -- end and stale sessions
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.teach_end(sid, nid);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'after the session ends students get nothing', 'ok', public.teach_session_for(code) is null);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'and can no longer open the PDF', 'ok', n = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.teach_start(cid, rid); sid := (j ->> 'session')::uuid;
  reset role;
  update public.teach_sessions set started_at = now() - interval '13 hours' where id = sid;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'a session left open over 12 hours closes by itself', 'ok', public.teach_session_for(code) is null);
  reset role;

  -- sharing notes
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.teach_share_notes(nid, cid2, true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'notes can only be shared with your own circles', 'ok', ok);
  perform public.teach_share_notes(nid, cid, true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.teach_my_notes() where id = nid and child_id is null;
  res := res || jsonb_build_object('t', 'circle students see shared notes', 'ok', n = 1);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'and can open the PDF under them', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.teach_my_notes() where id = nid and child_id = s1;
  res := res || jsonb_build_object('t', 'parents see their child''s shared notes', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.teach_notes;
  res := res || jsonb_build_object('t', 'other students cannot see them', 'ok', n = 0);
  reset role;
  select count(*) into n from public.notifications where user_id = s1 and dedupe_key = 'tn:' || nid || ':' || cid and link = '#student/learn';
  res := res || jsonb_build_object('t', 'students are told about shared notes', 'ok', n = 1);
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.teach_share_notes(nid, null, false);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.teach_notes;
  res := res || jsonb_build_object('t', 'unsharing hides them again', 'ok', n = 0);
  reset role;
  res := res || jsonb_build_object('t', 'audit chain still verifies', 'ok', private.audit_verify() is null);
  raise exception 'TEST_RESULTS %', res;
end $$;
