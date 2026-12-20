-- Security tests for migration 0012. Everything runs in one transaction that is rolled back at the end
-- (the final RAISE carries the results), so no test users, audit rows or settings are left behind.
-- Run with:  psql "$SUPABASE_DB_URL" -f tests/db/security_core_test.sql   (expects the TEST_RESULTS error)
do $$
declare
  res jsonb := '[]'::jsonb;
  tu uuid := gen_random_uuid(); ad uuid := gen_random_uuid(); sa uuid := gen_random_uuid(); st uuid := gen_random_uuid(); un uuid := gen_random_uuid();
  sess uuid := gen_random_uuid(); secret text := 'test-secret-' || encode(extensions.gen_random_bytes(24), 'hex');
  eh text := encode(extensions.digest('victim@example.test', 'sha256'), 'hex'); ih text := encode(extensions.digest('203.0.113.7', 'sha256'), 'hex');
  ok boolean; msg text; n int; j jsonb; i int;
begin
  -- helpers as nested blocks: as(<uid>, <aal>, <session>) is done inline with set_config
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Test Tutor"}', 'authenticated', 'authenticated', now()),
    (ad, 'zz-' || ad || '@test.local', '{"full_name":"Test Admin"}', 'authenticated', 'authenticated', now()),
    (sa, 'zz-' || sa || '@test.local', '{"full_name":"Test Super"}', 'authenticated', 'authenticated', now()),
    (st, 'zz-' || st || '@test.local', '{"full_name":"Test Student","birth_date":"2000-01-01"}', 'authenticated', 'authenticated', now()),
    (un, 'zz-' || un || '@test.local', '{"full_name":"Unverified"}', 'authenticated', 'authenticated', null);
  insert into public.user_roles (user_id, role) values (tu, 'tutor'), (ad, 'admin'), (sa, 'super_admin') on conflict do nothing;
  insert into private.service_secrets (name, hash) values ('server', encode(extensions.digest(convert_to(secret, 'UTF8'), 'sha256'), 'hex'))
    on conflict (name) do update set hash = excluded.hash;
  insert into private.security_pilot_users (user_id) select unnest(array[tu, ad, sa, st, un]);

  -- 1. Role trigger: granting admin was audited, logged and opened a high incident.
  select count(*) into n from public.audit_log where target_id = ad and action = 'role.granted' and details ->> 'role' = 'admin';
  res := res || jsonb_build_object('t', 'role grant audited', 'ok', n = 1);
  select count(*) into n from private.security_events where target_id = ad and kind = 'privilege_change' and severity = 'high';
  res := res || jsonb_build_object('t', 'role grant logged as high', 'ok', n = 1);
  res := res || jsonb_build_object('t', 'privilege incident opened', 'ok', exists (select 1 from private.security_incidents where rule = 'privilege_change' and rule_key = ad::text));

  -- 2. Audit log is append-only and the chain still verifies.
  begin update public.audit_log set action = 'x' where id = (select max(id) from public.audit_log); ok := false;
  exception when others then ok := sqlerrm like '%can''t be changed%'; end;
  res := res || jsonb_build_object('t', 'audit update blocked', 'ok', ok);
  begin delete from public.audit_log where id = (select max(id) from public.audit_log); ok := false;
  exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'audit delete blocked', 'ok', ok);
  res := res || jsonb_build_object('t', 'audit chain verifies', 'ok', private.audit_verify() is null);

  -- 3. Switches off: a professional without two-factor still works (production behaviour unchanged).
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal1', 'session_id', sess)::text, true);
  set local role authenticated;
  res := res || jsonb_build_object('t', 'switch off: tutor aal1 keeps role', 'ok', public.has_role('tutor'));
  reset role;

  -- 4. mfa_tutors in pilot: aal1 loses the professional role, aal2 has it.
  update private.security_settings set features = features || '{"mfa_tutors":"pilot"}';
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  res := res || jsonb_build_object('t', 'mfa_tutors: aal1 tutor blocked', 'ok', not public.has_role('tutor'));
  begin perform public.save_quiz('{"title":"x","questions":[]}'); ok := false; exception when others then ok := sqlerrm like '%Only professionals%'; end;
  res := res || jsonb_build_object('t', 'mfa_tutors: aal1 cannot create quiz', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  res := res || jsonb_build_object('t', 'mfa_tutors: aal2 tutor allowed', 'ok', public.has_role('tutor'));
  res := res || jsonb_build_object('t', 'my_security_state shows requirement', 'ok', (public.my_security_state() ->> 'tutor_needs_mfa')::boolean);
  reset role;

  -- 5. session_check in pilot: a token whose session was revoked stops working.
  update private.security_settings set features = features || '{"session_check":"pilot"}';
  insert into auth.sessions (id, user_id, created_at, updated_at, aal) values (sess, st, now(), now(), 'aal1');
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1', 'session_id', sess)::text, true);
  set local role authenticated;
  res := res || jsonb_build_object('t', 'session_check: live session ok', 'ok', public.is_active_user());
  select count(*) into n from public.my_sessions();
  res := res || jsonb_build_object('t', 'my_sessions lists own session', 'ok', n = 1);
  n := public.revoke_my_sessions(sess, false);
  res := res || jsonb_build_object('t', 'revoke own session', 'ok', n = 1);
  res := res || jsonb_build_object('t', 'session_check: revoked token refused', 'ok', not public.is_active_user());
  reset role;

  -- 6. email_verified in pilot: unverified accounts can't act.
  update private.security_settings set features = features || '{"email_verified":"pilot"}';
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  res := res || jsonb_build_object('t', 'email_verified: unverified refused', 'ok', not public.is_active_user());
  reset role;
  update private.security_settings set features = features || '{"session_check":"off","email_verified":"off"}';

  -- 7. Admin scopes in pilot: no scope -> refused; users scope -> allowed; support still refused.
  update private.security_settings set features = features || '{"admin_scopes":"pilot"}';
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  begin perform public.admin_list_users(''); ok := false; exception when others then ok := sqlerrm like '%doesn''t include%'; end;
  res := res || jsonb_build_object('t', 'scopes: admin without users scope refused', 'ok', ok);
  reset role;
  insert into private.admin_scopes (user_id, scope) values (ad, 'users');
  set local role authenticated;
  begin perform public.admin_list_users(''); ok := true; exception when others then ok := false; msg := sqlerrm; end;
  res := res || jsonb_build_object('t', 'scopes: users scope allows user list', 'ok', ok, 'msg', msg);
  begin perform public.support_inbox('open'); ok := false; exception when others then ok := sqlerrm like '%doesn''t include%'; end;
  res := res || jsonb_build_object('t', 'scopes: no support scope -> inbox refused', 'ok', ok);
  begin perform public.security_summary(7); ok := false; exception when others then ok := sqlerrm like '%doesn''t include%'; end;
  res := res || jsonb_build_object('t', 'scopes: no security scope -> Security Center refused', 'ok', ok);
  begin perform public.set_user_role(ad, 'super_admin', true); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'admin cannot make self super admin', 'ok', ok);
  reset role;

  -- 8. Privileged step-up in pilot: Super Admin needs a passkey grant for this session.
  update private.security_settings set features = features || '{"priv_stepup":"pilot"}';
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal2', 'session_id', sess)::text, true);
  set local role authenticated;
  begin perform public.update_platform_settings('{}'::jsonb); ok := false; exception when others then ok := sqlerrm like '%passkey%'; end;
  res := res || jsonb_build_object('t', 'stepup: settings refused without passkey', 'ok', ok);
  begin perform public.set_user_role(st, 'admin', true); ok := false; exception when others then ok := sqlerrm like '%passkey%'; end;
  res := res || jsonb_build_object('t', 'stepup: granting admin refused without passkey', 'ok', ok);
  reset role;
  -- The server records a verified passkey assertion (anon key + server secret).
  set local role anon;
  j := public.passkey_server(secret, 'grant', jsonb_build_object('user_id', sa, 'session_id', sess, 'credential_id', 'test'));
  begin perform public.passkey_server('wrong-secret-wrong-secret-wrong-secret', 'grant', jsonb_build_object('user_id', sa, 'session_id', sess)); ok := false;
  exception when others then ok := sqlerrm = 'Not allowed.'; end;
  res := res || jsonb_build_object('t', 'passkey_server rejects bad secret', 'ok', ok);
  reset role;
  set local role authenticated;
  begin perform public.update_platform_settings('{}'::jsonb); ok := true; msg := null; exception when others then ok := sqlerrm not like '%passkey%'; msg := sqlerrm; end;
  res := res || jsonb_build_object('t', 'stepup: allowed after passkey grant', 'ok', ok, 'msg', msg);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal2', 'session_id', gen_random_uuid())::text, true);
  set local role authenticated;
  begin perform public.update_platform_settings('{}'::jsonb); ok := false; exception when others then ok := sqlerrm like '%passkey%'; end;
  res := res || jsonb_build_object('t', 'stepup: grant is bound to its session', 'ok', ok);
  reset role;

  -- 9. Sign-in records: lockout after 5 failures, check refuses, success after failures is suspicious.
  set local role anon;
  for i in 1..5 loop
    j := public.auth_login_result(secret, jsonb_build_object('email_hash', eh, 'ip_hash', ih, 'ip_prefix', '203.0.113.x', 'user_agent', 'Test', 'success', false, 'reason', 'invalid_credentials'));
  end loop;
  res := res || jsonb_build_object('t', 'lockout after 5 failures', 'ok', (j ->> 'locked')::boolean);
  j := public.auth_login_check(secret, eh, ih);
  res := res || jsonb_build_object('t', 'locked account refused', 'ok', not (j ->> 'allowed')::boolean and j ->> 'reason' = 'account');
  j := public.auth_login_result(secret, jsonb_build_object('email_hash', eh, 'ip_hash', ih, 'success', true, 'user_id', st,
        'device_hash', encode(extensions.digest('dev1', 'sha256'), 'hex'), 'user_agent', 'Test'));
  res := res || jsonb_build_object('t', 'success after failures flagged', 'ok', (j ->> 'suspicious')::boolean);
  j := public.auth_login_result(secret, jsonb_build_object('email_hash', eh, 'ip_hash', ih, 'success', true, 'user_id', st,
        'device_hash', encode(extensions.digest('dev2', 'sha256'), 'hex'), 'user_agent', 'Other'));
  res := res || jsonb_build_object('t', 'second device detected', 'ok', (j ->> 'new_device')::boolean);
  reset role;
  res := res || jsonb_build_object('t', 'lockout incident opened', 'ok', exists (select 1 from private.security_incidents where rule = 'account_locked' and rule_key = eh));
  res := res || jsonb_build_object('t', 'user told about new sign-in', 'ok', exists (select 1 from public.notifications where user_id = st and kind = 'security'));

  -- 10. Nobody else can reach the security internals.
  perform set_config('request.jwt.claims', json_build_object('sub', st, 'role', 'authenticated', 'aal', 'aal1')::text, true);
  set local role authenticated;
  begin perform public.ingest_security_event(secret, '{"kind":"rate_limited"}'); ok := false; exception when others then ok := sqlstate = '42501'; end;
  res := res || jsonb_build_object('t', 'signed-in user cannot call server functions', 'ok', ok);
  begin perform count(*) from private.security_events; ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'signed-in user cannot read events table', 'ok', ok);
  begin perform public.security_summary(7); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'student refused Security Center', 'ok', ok);
  begin perform public.admin_revoke_sessions(tu, 'x'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'student cannot sign out others', 'ok', ok);
  reset role;
  set local role anon;
  begin perform public.security_summary(7); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'anonymous refused Security Center', 'ok', ok);
  reset role;

  -- 11. Logs never keep secrets.
  j := private.clean_details('{"password":"p","access_token":"t","email":"a@b.c","route":"/x","nested":{"refresh_token":"r","ok":1}}');
  res := res || jsonb_build_object('t', 'log details cleaned', 'ok', not (j ? 'password') and not (j ? 'access_token') and not (j ? 'email') and (j ? 'route') and not (j -> 'nested' ? 'refresh_token'));

  -- 12. Security staff can work an incident end to end.
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  set local role authenticated;
  j := public.security_summary(7);
  res := res || jsonb_build_object('t', 'summary for super admin', 'ok', (j ->> 'audit_ok')::boolean);
  n := public.security_incident_create('Test incident', 'low', 'testing');
  begin perform public.security_incident_update(n, 'resolved', null, null); ok := false; exception when others then ok := sqlerrm like '%Add a note%'; end;
  res := res || jsonb_build_object('t', 'closing needs a note', 'ok', ok);
  perform public.security_incident_update(n, 'resolved', null, 'Test done');
  j := public.security_incident(n);
  res := res || jsonb_build_object('t', 'incident workflow recorded', 'ok', j -> 'incident' ->> 'status' = 'resolved' and jsonb_array_length(j -> 'notes') >= 2);
  reset role;

  raise exception 'TEST_RESULTS %', res;
end $$;
