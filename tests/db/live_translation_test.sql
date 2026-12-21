-- Tests for migration 0015 (Live Translation). Rolled back by the final RAISE, like the other database tests.
do $$
declare
  res jsonb := '[]'::jsonb;
  tu uuid := gen_random_uuid(); ad uuid := gen_random_uuid(); kid uuid := gen_random_uuid(); pa uuid := gen_random_uuid(); other uuid := gen_random_uuid();
  mid uuid; code text := 'tst-xlat-abc'; j jsonb; ok boolean; n int; exp timestamptz;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (ad, 'zz-' || ad || '@test.local', '{"full_name":"Ada Adult","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (kid, 'zz-' || kid || '@test.local', '{"full_name":"Kai Kid","birth_date":"2011-03-01"}', 'authenticated', 'authenticated', now()),
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now()),
    (other, 'zz-' || other || '@test.local', '{"full_name":"Olly Other","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (tu, 'tutor'), (pa, 'parent'), (ad, 'student'), (kid, 'student'), (other, 'student') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id) values (pa, kid);
  insert into public.child_settings (student_id) values (kid) on conflict do nothing;
  insert into public.meetings (code, host_id, title, kind) values (code, tu, 'Quadratics', 'lesson') returning id into mid;
  insert into public.meeting_participants (meeting_id, user_id) values (mid, ad), (mid, kid);
  insert into public.lessons (tutor_id, student_id, meeting_id, title, starts_at) values (tu, kid, mid, 'Quadratics', now());
  update private.translation_settings set enabled = true, daily_chars = 150000, transcript_retention_days = 0;

  res := res || jsonb_build_object('t', 'test child counts as a minor', 'ok', private.is_restricted_student(kid));

  -- Signed out
  set local role anon;
  begin j := public.translation_begin(code, 10, 'caption'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'signed-out callers cannot use the gate', 'ok', ok);
  reset role;

  -- Stranger, participant, host
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'someone not in the meeting is refused', 'ok', j ->> 'reason' = 'meeting');
  begin perform public.set_child_translation(kid, 'on'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'only a linked parent can change a child''s speech setting', 'ok', ok);
  begin perform public.update_translation_settings('{"enabled":false}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'only a Super Admin can change platform translation settings', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 40, 'caption');
  res := res || jsonb_build_object('t', 'a participant may translate', 'ok', (j ->> 'ok')::boolean and not (j ->> 'minor')::boolean);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 40, 'caption');
  res := res || jsonb_build_object('t', 'the host may translate', 'ok', (j ->> 'ok')::boolean and (j ->> 'host')::boolean);
  reset role;

  -- Waiting room: a participant not yet let in is refused
  update public.meetings set waiting_room = true where id = mid;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'waiting-room participant not yet admitted is refused', 'ok', j ->> 'reason' = 'meeting');
  reset role;
  insert into public.meeting_admissions (meeting_id, user_id, status) values (mid, ad, 'admitted'), (mid, kid, 'admitted');
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'admitted participant may translate', 'ok', (j ->> 'ok')::boolean);
  reset role;

  -- Child: default on_device; parent turns it off
  perform set_config('request.jwt.claims', json_build_object('sub', kid, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'child default: allowed, on-device only', 'ok', (j ->> 'ok')::boolean and j ->> 'speech' = 'on_device' and (j ->> 'minor')::boolean);
  j := public.translation_context(code);
  res := res || jsonb_build_object('t', 'meeting page learns the child''s setting', 'ok', j ->> 'speech' = 'on_device' and (j ->> 'minor')::boolean);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.set_child_translation(kid, 'off');
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'a parent watching their child''s lesson may read translations', 'ok', (j ->> 'ok')::boolean and (j ->> 'observer')::boolean);
  reset role;
  select count(*) into n from public.audit_log where target_id = kid and action = 'family.settings' and details ->> 'speech_translation' = 'off';
  res := res || jsonb_build_object('t', 'parent''s change is audited', 'ok', n = 1);
  perform set_config('request.jwt.claims', json_build_object('sub', kid, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'child''s speech refused when the parent turned it off', 'ok', j ->> 'reason' = 'parent');
  j := public.translation_begin(code, 10, 'document');
  res := res || jsonb_build_object('t', 'child can still translate shared material', 'ok', (j ->> 'ok')::boolean);
  reset role;

  -- Daily limit, and refusals don't use it up
  update private.translation_settings set daily_chars = 100;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 50, 'caption');
  res := res || jsonb_build_object('t', 'within the daily limit', 'ok', (j ->> 'ok')::boolean and (j ->> 'remaining')::int = 10);
  j := public.translation_begin(code, 50, 'caption');
  res := res || jsonb_build_object('t', 'over the daily limit is refused', 'ok', j ->> 'reason' = 'limit');
  reset role;
  select chars into n from private.translation_usage where user_id = tu and day = current_date;
  res := res || jsonb_build_object('t', 'a refused request is not counted', 'ok', n = 90);
  update private.translation_settings set daily_chars = 150000, enabled = false;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.translation_begin(code, 10, 'caption');
  res := res || jsonb_build_object('t', 'platform switch off refuses everyone', 'ok', j ->> 'reason' = 'off');
  reset role;
  update private.translation_settings set enabled = true;

  -- Preferences: each person sees and writes only their own
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  insert into public.translation_prefs (listen_lang, mode) values ('fr', 'both');
  begin insert into public.translation_prefs (user_id, listen_lang) values (other, 'es'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'cannot write another person''s preferences', 'ok', ok);
  begin insert into public.translation_prefs (listen_lang) values ('<script>'); ok := false; exception when others then ok := true; end;
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.translation_prefs;
  res := res || jsonb_build_object('t', 'cannot read another person''s preferences', 'ok', n = 0);
  reset role;

  -- Saved transcripts: impossible while retention is 0
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.set_meeting_transcripts(mid, 'consent'); ok := false; exception when others then ok := sqlerrm like '%turned off%'; end;
  res := res || jsonb_build_object('t', 'transcripts can''t be turned on when the platform keeps none', 'ok', ok);
  reset role;
  update private.translation_settings set transcript_retention_days = 7;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.set_meeting_transcripts(mid, 'consent'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'only the host can turn transcripts on', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.set_meeting_transcripts_by_code(code, 'consent');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.save_transcript_line(code, 'en', 'hello'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'nothing is saved without the speaker''s agreement', 'ok', ok);
  perform public.set_transcript_consent(code, true);
  perform public.save_transcript_line(code, 'en', 'x squared plus five x plus six');
  reset role;
  select expires_at into exp from public.transcript_lines where meeting_id = mid and speaker_id = ad;
  res := res || jsonb_build_object('t', 'saved line expires after the retention period', 'ok', exp between now() + interval '6 days 23 hours' and now() + interval '7 days 1 hour');
  perform set_config('request.jwt.claims', json_build_object('sub', kid, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.set_transcript_consent(code, true); perform public.save_transcript_line(code, 'en', 'my answer'); ok := false; exception when others then ok := sqlerrm like '%parent%'; end;
  res := res || jsonb_build_object('t', 'a child whose parent turned speech off can''t save lines', 'ok', ok);
  perform public.set_transcript_consent(code, false);
  select count(*) into n from public.transcript_lines;
  res := res || jsonb_build_object('t', 'a participant who didn''t agree can''t read the transcript', 'ok', n = 0);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.transcript_lines;
  res := res || jsonb_build_object('t', 'a stranger can''t read the transcript', 'ok', n = 0);
  begin insert into public.transcript_lines (meeting_id, speaker_id, lang, body, expires_at) values (mid, other, 'en', 'fake', now() + interval '1 day'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'nobody can write lines directly', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.transcript_lines;
  res := res || jsonb_build_object('t', 'a parent of a child in the lesson can read it', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.meeting_transcript_by_code(code) where speaker = 'Ada';
  res := res || jsonb_build_object('t', 'host reads the transcript with first names', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.set_transcript_consent(code, false);
  reset role;
  select count(*) into n from public.transcript_lines where meeting_id = mid;
  res := res || jsonb_build_object('t', 'withdrawing agreement deletes the person''s lines', 'ok', n = 0);
  insert into public.transcript_lines (meeting_id, speaker_id, lang, body, expires_at) values (mid, ad, 'en', 'old', now() - interval '1 minute');
  perform private.purge_transcripts();
  select count(*) into n from public.transcript_lines where meeting_id = mid;
  res := res || jsonb_build_object('t', 'expired lines are purged', 'ok', n = 0);
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  perform public.set_meeting_transcripts(mid, 'off');
  reset role;
  select count(*) into n from public.transcript_consents where meeting_id = mid;
  res := res || jsonb_build_object('t', 'turning transcripts off clears agreements', 'ok', n = 0);
  res := res || jsonb_build_object('t', 'audit chain still verifies', 'ok', private.audit_verify() is null);

  raise exception 'TEST_RESULTS %', res;
end $$;
