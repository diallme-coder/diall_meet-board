-- Tests for migration 0023 (AI cost monitoring, Study Circle context). Rolled back by the final RAISE.
do $$
declare
  res jsonb := '[]'::jsonb;
  secret text := 'test-server-secret-0123456789abcdef-0123456789';
  st uuid := gen_random_uuid(); other uuid := gen_random_uuid(); tu uuid := gen_random_uuid(); pa uuid := gen_random_uuid();
  ad uuid := gen_random_uuid(); sa uuid := gen_random_uuid(); cid uuid; ok boolean; j jsonb; n int;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (st, 'zz-' || st || '@test.local', '{"full_name":"Sam Student","birth_date":"2011-01-01"}', 'authenticated', 'authenticated', now()),
    (other, 'zz-' || other || '@test.local', '{"full_name":"Olly Other","birth_date":"2011-01-01"}', 'authenticated', 'authenticated', now()),
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now()),
    (ad, 'zz-' || ad || '@test.local', '{"full_name":"Ada Admin"}', 'authenticated', 'authenticated', now()),
    (sa, 'zz-' || sa || '@test.local', '{"full_name":"Sue Super"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (st, 'student'), (other, 'student'), (tu, 'tutor'), (pa, 'parent'), (ad, 'admin'), (sa, 'super_admin') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id) values (pa, st);
  insert into public.study_circles (name, subject, tutor_id, created_by) values ('Algebra Club', 'Math', tu, tu) returning id into cid;
  insert into public.circle_members (circle_id, student_id, status) values (cid, st, 'active'), (cid, other, 'pending_parent');
  insert into private.service_secrets (name, hash) values ('server', encode(extensions.digest(convert_to(secret, 'UTF8'), 'sha256'), 'hex'))
    on conflict (name) do update set hash = excluded.hash;

  -- Cost records come only from the server.
  begin perform public.ai_srv_record('wrong-secret-wrong-secret-wrong-secret', 'tutor', 'claude-haiku-5-5', 1, 1, 1); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a wrong server secret is refused', 'ok', ok);
  perform public.ai_srv_record(secret, 'zztest', 'claude-haiku-5-5', 1200, 300, 270);
  j := public.ai_srv_record(secret, 'zztest', 'claude-haiku-5-5', 800, 200, 180);
  perform public.ai_srv_record(secret, 'zztest', 'claude-haiku-5-5', 0, 0, 0, 'rate_limited');
  select count(*) into n from private.ai_costs where feature = 'zztest' and requests = 3 and errors = 1 and input_tokens = 2000 and output_tokens = 500 and cost_micros = 450 and last_error = 'rate_limited';
  res := res || jsonb_build_object('t', 'daily totals add up per feature and model', 'ok', n = 1);
  res := res || jsonb_build_object('t', 'the server learns today''s total cost (for the budget)', 'ok', (j ->> 'cost_today_usd')::numeric >= 0.00045 - 0.00027);
  begin perform public.ai_srv_record(secret, 'Bad Feature!', 'm', 1, 1, 1); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'feature names are checked', 'ok', ok);
  select count(*) into n from information_schema.columns where table_schema = 'private' and table_name = 'ai_costs' and column_name ~ '(user|student|question|answer|text)';
  res := res || jsonb_build_object('t', 'no student or question columns exist in the cost table', 'ok', n = 0);
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.ai_srv_record(secret, 'zztest', 'm', 1, 1, 1); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'signed-in users cannot call the server function', 'ok', ok);
  begin select count(*) into n from private.ai_costs; ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'users cannot read the cost table', 'ok', ok);
  reset role;

  -- Who can see the summary.
  foreach j in array array[jsonb_build_object('u', st, 'aal', 'aal2'), jsonb_build_object('u', tu, 'aal', 'aal2'), jsonb_build_object('u', pa, 'aal', 'aal2'), jsonb_build_object('u', sa, 'aal', 'aal1')] loop
    perform set_config('request.jwt.claims', json_build_object('sub', j ->> 'u', 'role', 'authenticated', 'aal', j ->> 'aal')::text, true); set local role authenticated;
    begin perform public.ai_cost_summary(30); ok := false; exception when others then ok := true; end;
    reset role;
    if not ok then res := res || jsonb_build_object('t', 'summary refused for ' || (j ->> 'u'), 'ok', false); end if;
  end loop;
  res := res || jsonb_build_object('t', 'students, tutors, parents and staff without 2FA cannot see AI costs', 'ok', true);
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal2')::text, true); set local role authenticated;
  j := public.ai_cost_summary(7);
  reset role;
  res := res || jsonb_build_object('t', 'the Super Admin sees totals by feature and day', 'ok', j ->> 'days' = '7' and (j -> 'totals' ->> 'requests')::int >= 3
    and exists (select 1 from jsonb_array_elements(j -> 'by_feature') x where x ->> 'feature' = 'zztest' and (x ->> 'cost_usd')::numeric = 0.00045));
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated', 'aal', 'aal2')::text, true); set local role authenticated;
  begin j := public.ai_cost_summary(30); ok := j is not null; exception when others then ok := private.sec_on('admin_scopes'); end;
  reset role;
  res := res || jsonb_build_object('t', 'administrators see it when they have the reports scope (or scopes are off)', 'ok', ok);

  -- Study Circle context.
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.ai_tutor_circle(cid);
  res := res || jsonb_build_object('t', 'an active member gets the circle name and subject only', 'ok', j = jsonb_build_object('name', 'Algebra Club', 'subject', 'Math'));
  reset role;
  foreach j in array array[to_jsonb(other), to_jsonb(pa)] loop
    perform set_config('request.jwt.claims', json_build_object('sub', j #>> '{}', 'role', 'authenticated')::text, true); set local role authenticated;
    begin perform public.ai_tutor_circle(cid); ok := false; exception when others then ok := true; end;
    reset role;
    if not ok then res := res || jsonb_build_object('t', 'circle context refused for ' || (j #>> '{}'), 'ok', false); end if;
  end loop;
  res := res || jsonb_build_object('t', 'pending members and parents cannot use a circle as context', 'ok', true);
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'the circle''s tutor can', 'ok', (public.ai_tutor_circle(cid) ->> 'subject') = 'Math');
  begin perform public.ai_tutor_circle(gen_random_uuid()); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'an unknown circle is refused the same way', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  begin perform public.ai_tutor_circle(cid); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'signed-out visitors cannot call it', 'ok', ok);
  reset role;
  raise exception 'TEST_RESULTS %', res;
end $$;
