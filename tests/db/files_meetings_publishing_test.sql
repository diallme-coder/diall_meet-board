-- Tests for migration 0013. Rolled back by the final RAISE, like security_core_test.sql.
do $$
declare
  res jsonb := '[]'::jsonb;
  tu uuid := gen_random_uuid(); st uuid := gen_random_uuid(); other uuid := gen_random_uuid(); pa uuid := gen_random_uuid();
  secret text := 'test-secret-' || encode(extensions.gen_random_bytes(24), 'hex');
  c uuid; aid uuid; mid uuid; code text := 'tst-abcd-efg'; j jsonb; ok boolean; n int; ann uuid; fpath text; msg text;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (st, 'zz-' || st || '@test.local', '{"full_name":"Sam Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (other, 'zz-' || other || '@test.local', '{"full_name":"Olly Other","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (tu, 'tutor'), (pa, 'parent') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id) values (pa, st);
  insert into private.service_secrets (name, hash) values ('server', encode(extensions.digest(convert_to(secret, 'UTF8'), 'sha256'), 'hex'))
    on conflict (name) do update set hash = excluded.hash;
  insert into private.security_pilot_users (user_id) select unnest(array[tu, st, other, pa]);
  update private.security_settings set features = features || '{"file_scan":"pilot"}';
  insert into public.study_circles (name, subject, tutor_id, created_by) values ('Algebra', 'Math', tu, tu) returning id into c;
  insert into public.circle_members (circle_id, student_id, status) values (c, st, 'active');

  -- Draft assignment with a worksheet.
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  aid := public.save_assignment(null, 'Worksheet 1', 'Math', '', now() + interval '2 days', null, c);
  j := public.validate_assignment(aid);
  res := res || jsonb_build_object('t', 'draft without instructions or file fails validation', 'ok', jsonb_array_length(j -> 'errors') = 1);
  begin perform public.publish_assignment(aid); ok := false; exception when others then ok := sqlerrm like '%instructions%'; end;
  res := res || jsonb_build_object('t', 'publish blocked by validation', 'ok', ok);
  reset role;
  fpath := tu || '/' || gen_random_uuid() || '-sheet.pdf';
  insert into storage.objects (bucket_id, name, owner) values ('materials', fpath, tu);
  set local role authenticated;
  perform public.attach_assignment_file(aid, fpath, 'sheet.pdf', 1000);
  j := public.validate_assignment(aid);
  res := res || jsonb_build_object('t', 'unscanned attachment blocks publishing (file_scan on)', 'ok', (j -> 'errors') ->> 0 like '%malware%');
  reset role;

  -- Student can't see the draft.
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from public.assignments where id = aid;
  res := res || jsonb_build_object('t', 'student cannot see draft', 'ok', n = 0);
  reset role;

  -- Server records a clean scan; publish succeeds.
  set local role anon;
  begin perform public.record_file_scan('bad-secret-bad-secret-bad-secret-bad', jsonb_build_object('status', 'clean', 'bucket', 'materials', 'name', fpath)); ok := false;
  exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'scan record needs the server secret', 'ok', ok);
  j := public.record_file_scan(secret, jsonb_build_object('status', 'clean', 'bucket', 'materials', 'name', fpath, 'owner_id', tu, 'engine', 'test'));
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  begin perform public.publish_assignment(aid); ok := true; exception when others then ok := false; msg := sqlerrm; end;
  res := res || jsonb_build_object('t', 'publish after clean scan', 'ok', ok, 'msg', msg);
  reset role;

  -- Assigned student and parent see the assignment and can open the file; an outsider can't.
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from public.assignments where id = aid;
  res := res || jsonb_build_object('t', 'student sees published assignment', 'ok', n = 1);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'student can open clean worksheet', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'linked parent can open worksheet', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from public.assignments where id = aid;
  res := res || jsonb_build_object('t', 'outsider cannot see assignment', 'ok', n = 0);
  select count(*) into n from storage.objects where bucket_id = 'materials' and name = fpath;
  res := res || jsonb_build_object('t', 'outsider cannot open worksheet', 'ok', n = 0);
  reset role;

  -- A file without a clean scan stays hidden from the tutor (homework) while the owner still sees it.
  insert into storage.objects (bucket_id, name, owner) values ('homework', st || '/hw.pdf', st);
  insert into public.homework (student_id, tutor_id, title, file_path, file_name) values (st, tu, 'HW', st || '/hw.pdf', 'hw.pdf');
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'homework' and name = st || '/hw.pdf';
  res := res || jsonb_build_object('t', 'tutor cannot open unscanned homework', 'ok', n = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from storage.objects where bucket_id = 'homework' and name = st || '/hw.pdf';
  res := res || jsonb_build_object('t', 'student still sees own pending file', 'ok', n = 1);
  select count(*) into n from public.file_status('homework', array[st || '/hw.pdf', tu || '/x.pdf']) where status = 'pending';
  res := res || jsonb_build_object('t', 'file_status: own pending only', 'ok', n = 1);
  reset role;

  -- Announcements: draft hidden; published visible to member and parent; notifications sent.
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  ann := public.save_announcement(null, c, 'Test on Friday', 'Bring a calculator.');
  j := public.validate_announcement(ann, null);
  res := res || jsonb_build_object('t', 'announcement validates', 'ok', jsonb_array_length(j -> 'errors') = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from public.announcements where id = ann;
  res := res || jsonb_build_object('t', 'member cannot see draft announcement', 'ok', n = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  perform public.publish_announcement(ann, null);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from public.announcements where id = ann;
  res := res || jsonb_build_object('t', 'parent sees published announcement', 'ok', n = 1);
  reset role;
  res := res || jsonb_build_object('t', 'member and parent notified', 'ok', (select count(*) from public.notifications where dedupe_key = 'ann:' || ann) = 2);
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  select count(*) into n from public.announcements where id = ann;
  res := res || jsonb_build_object('t', 'outsider cannot see announcement', 'ok', n = 0);
  begin perform public.save_announcement(null, c, 'x', 'y'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'non-professional cannot post', 'ok', ok);
  reset role;

  -- Meetings: waiting room, admission, host-only screen sharing, denial logging.
  insert into public.meetings (code, host_id, title, kind, access) values (code, tu, 'Lesson', 'meeting', 'invited') returning id into mid;
  insert into public.meeting_participants (meeting_id, user_id) values (mid, st);
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  perform public.update_meeting_settings(mid, true, 'host', 'consent');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  j := public.join_meeting(code);
  res := res || jsonb_build_object('t', 'invited student waits', 'ok', j ->> 'status' = 'waiting');
  begin perform public.admit_to_meeting(code, st, true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'student cannot admit', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  select count(*) into n from public.meeting_waiting(code);
  res := res || jsonb_build_object('t', 'host sees waiting list', 'ok', n = 1);
  perform public.admit_to_meeting(code, st, true);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  j := public.join_meeting(code);
  res := res || jsonb_build_object('t', 'admitted student allowed', 'ok', j ->> 'status' = 'allowed');
  res := res || jsonb_build_object('t', 'screen share off for non-host', 'ok', (j -> 'perms' ->> 'screen')::boolean = false);
  res := res || jsonb_build_object('t', 'recording mode reported', 'ok', j ->> 'recording' = 'consent' and not (j ->> 'consented')::boolean);
  perform public.give_recording_consent(code, true);
  j := public.join_meeting(code);
  res := res || jsonb_build_object('t', 'consent recorded', 'ok', (j ->> 'consented')::boolean);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  j := public.join_meeting(code);
  res := res || jsonb_build_object('t', 'uninvited user denied', 'ok', j ->> 'status' = 'denied');
  begin perform public.give_recording_consent(code, true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'outsider cannot consent', 'ok', ok);
  reset role;
  res := res || jsonb_build_object('t', 'denied join logged', 'ok', exists (select 1 from private.security_events where kind = 'access_denied' and actor_id = other));

  raise exception 'TEST_RESULTS %', res;
end $$;
