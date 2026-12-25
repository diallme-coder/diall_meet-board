-- Tests for migrations 0021 (family billing) and 0022 (plan enforcement). Rolled back by the final RAISE.
-- 0022 is applied to the shared database only at go-live, so this file loads it inside the same transaction
-- (psql: node scripts/run-db-tests.js). Without psql, run 0022 and the DO block below as one statement.
begin;
\ir ../../supabase/migrations/0022_family_billing_enforcement.sql
do $$
declare
  res jsonb := '[]'::jsonb;
  secret text := 'test-server-secret-0123456789abcdef-0123456789';
  pa uuid := gen_random_uuid(); pb uuid := gen_random_uuid(); s1 uuid := gen_random_uuid(); s2 uuid := gen_random_uuid(); s3 uuid := gen_random_uuid();
  tu uuid := gen_random_uuid(); ad uuid := gen_random_uuid(); sa uuid := gen_random_uuid(); lg uuid := gen_random_uuid();
  ok boolean; msg text; n int; n2 int; j jsonb; c1 uuid; c2 uuid; mcode text; ts timestamptz; pid uuid;
  fut bigint := extract(epoch from now() + interval '30 days')::bigint;
  past bigint := extract(epoch from now() - interval '1 day')::bigint;
begin
  insert into auth.users (id, email, raw_user_meta_data, aud, role, email_confirmed_at) values
    (pa, 'zz-' || pa || '@test.local', '{"full_name":"Pat Parent"}', 'authenticated', 'authenticated', now()),
    (pb, 'zz-' || pb || '@test.local', '{"full_name":"Bo Parent"}', 'authenticated', 'authenticated', now()),
    (lg, 'zz-' || lg || '@test.local', '{"full_name":"Lee Legacy"}', 'authenticated', 'authenticated', now()),
    (s1, 'zz-' || s1 || '@test.local', '{"full_name":"Sam Kid","birth_date":"2011-06-01"}', 'authenticated', 'authenticated', now()),
    (s2, 'zz-' || s2 || '@test.local', '{"full_name":"Sia Kid","birth_date":"2011-06-01"}', 'authenticated', 'authenticated', now()),
    (s3, 'zz-' || s3 || '@test.local', '{"full_name":"Sol Kid","birth_date":"2011-06-01"}', 'authenticated', 'authenticated', now()),
    (tu, 'zz-' || tu || '@test.local', '{"full_name":"Tess Tutor"}', 'authenticated', 'authenticated', now()),
    (ad, 'zz-' || ad || '@test.local', '{"full_name":"Ada Admin"}', 'authenticated', 'authenticated', now()),
    (sa, 'zz-' || sa || '@test.local', '{"full_name":"Sue Super"}', 'authenticated', 'authenticated', now());
  insert into public.user_roles (user_id, role) values (pa, 'parent'), (pb, 'parent'), (lg, 'parent'), (s1, 'student'), (s2, 'student'), (s3, 'student'),
    (tu, 'tutor'), (ad, 'admin'), (sa, 'super_admin') on conflict do nothing;
  insert into public.parent_links (parent_id, student_id, created_at) values (pa, s1, now() - interval '3 days'), (pa, s2, now() - interval '2 days'), (pa, s3, now() - interval '1 day');
  insert into private.service_secrets (name, hash) values ('server', encode(extensions.digest(convert_to(secret, 'UTF8'), 'sha256'), 'hex'))
    on conflict (name) do update set hash = excluded.hash;
  update public.platform_settings set ai_tutor_enabled = true where id;

  -- ---------------------------------------------------------------- plans, defaults, who reads what
  j := private.family_entitlement(pa);
  res := res || jsonb_build_object('t', 'a parent with no plan is on Free (no circles, no paid features)', 'ok',
    j ->> 'plan' = 'free' and j ->> 'state' = 'none' and (j ->> 'max_circles')::int = 0 and not (j -> 'entitlements' ->> 'create_circles')::boolean);
  select count(*) into n from public.billing_plans where id in ('free', 'family_basic', 'family_premium');
  res := res || jsonb_build_object('t', 'the three plans exist', 'ok', n = 3);
  select count(*) into n from public.billing_plans where id = 'family_basic' and monthly_cents = 999 and annual_cents = 9999 and max_circles = 2 and max_children = 2;
  select count(*) into n2 from public.billing_plans where id = 'family_premium' and monthly_cents = 1999 and annual_cents = 19999 and max_circles is null;
  res := res || jsonb_build_object('t', 'prices and limits match the plan sheet', 'ok', n = 1 and n2 = 1);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true); set local role anon;
  select count(*) into n from public.billing_plans;
  res := res || jsonb_build_object('t', 'visitors can read the price list', 'ok', n >= 3);
  reset role;

  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  begin update public.billing_plans set monthly_cents = 1 where id = 'family_basic'; get diagnostics n = row_count; ok := n = 0; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot change prices directly', 'ok', ok);
  begin insert into public.subscriptions (user_id, plan, status) values (pa, 'family_premium', 'active'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot give themselves a plan', 'ok', ok);
  begin insert into public.billing_invoices (id, user_id, status) values ('in_fake000001', pa, 'paid'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot write invoices', 'ok', ok);
  select count(*) into n from public.billing_promotions;
  res := res || jsonb_build_object('t', 'parents cannot read promotions', 'ok', n = 0);
  begin perform public.billing_update_plan('family_basic', '{"monthly_cents":1}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot edit plans through the function', 'ok', ok);
  begin perform public.billing_analytics(); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot see billing analytics', 'ok', ok);
  begin perform public.billing_support_lookup('zz-' || pb || '@test.local'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'parents cannot look up other subscriptions', 'ok', ok);
  begin perform public.billing_srv_sync('wrong-secret-wrong-secret-wrong-secret', '{}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'signed-in users cannot call the server-only functions', 'ok', ok);
  j := public.billing_overview();
  res := res || jsonb_build_object('t', 'the parent overview shows plans, usage and Free', 'ok',
    jsonb_array_length(j -> 'plans') = 3 and (j -> 'usage' ->> 'children')::int = 3 and j -> 'entitlement' ->> 'plan' = 'free' and j -> 'subscription' = 'null'::jsonb);
  pid := public.billing_request('family_basic', 'year');
  select count(*) into n from public.support_tickets where id = pid and subject like 'Plan request: Family Basic (annual)%';
  res := res || jsonb_build_object('t', 'a parent can ask for a plan when card payments are not set up', 'ok', n = 1);
  begin perform public.billing_request('free', 'month'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'only paid plans can be requested', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.billing_request('family_basic', 'month'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'non-parents cannot request family plans', 'ok', ok);
  reset role;

  -- ---------------------------------------------------------------- Super Admin pricing (2FA required)
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal1')::text, true); set local role authenticated;
  begin perform public.billing_update_plan('family_basic', '{"tagline":"x"}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a super admin without 2FA cannot change billing', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated', 'aal', 'aal2')::text, true); set local role authenticated;
  begin perform public.billing_update_plan('family_basic', '{"tagline":"x"}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'administrators cannot change prices', 'ok', ok);
  begin perform public.billing_update_config('{"grace_days":30}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'administrators cannot change the grace period setting', 'ok', ok);
  reset role;

  -- The server registers Stripe prices (only for a super admin actor).
  begin perform public.billing_srv_set_prices('wrong-secret-wrong-secret-wrong-secret', sa, 'family_basic', 'prod_TestBasic01', 'price_TestBasicM1', 'price_TestBasicY1'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a wrong server secret is refused', 'ok', ok);
  begin perform public.billing_srv_set_prices(secret, ad, 'family_basic', 'prod_TestBasic01', 'price_TestBasicM1', 'price_TestBasicY1'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'only a super admin can sync prices, even through the server', 'ok', ok);
  perform public.billing_srv_set_prices(secret, sa, 'family_basic', 'prod_TestBasic01', 'price_TestBasicM1', 'price_TestBasicY1');
  perform public.billing_srv_set_prices(secret, sa, 'family_premium', 'prod_TestPrem001', 'price_TestPremM01', 'price_TestPremY01');
  select count(*) into n from private.billing_prices where price_id in ('price_TestBasicM1', 'price_TestBasicY1', 'price_TestPremM01', 'price_TestPremY01');
  res := res || jsonb_build_object('t', 'synced prices are recorded with their plan and interval', 'ok', n = 4);

  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal2')::text, true); set local role authenticated;
  begin perform public.billing_update_plan('free', '{"monthly_cents":100,"annual_cents":1000}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'the Free plan cannot be given a price', 'ok', ok);
  begin perform public.billing_update_plan('family_basic', '{"entitlements":{"root":true}}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'unknown feature switches are refused', 'ok', ok);
  begin perform public.billing_update_plan('family_basic', '{"features":["<script>alert(1)</script>"]}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'feature text cannot hold code', 'ok', ok);
  begin perform public.billing_update_plan('family_basic', '{"stripe_price_monthly":"price_Evil00001"}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'Stripe price ids cannot be set by hand', 'ok', ok);
  perform public.billing_update_plan('family_premium', '{"tagline":"Everything for the family."}');
  select count(*) into n from public.billing_plans where id = 'family_premium' and stripe_price_monthly = 'price_TestPremM01';
  res := res || jsonb_build_object('t', 'a text-only change keeps the Stripe prices', 'ok', n = 1);
  perform public.billing_update_plan('family_premium', '{"annual_cents":18999}');
  select count(*) into n from public.billing_plans where id = 'family_premium' and annual_cents = 18999 and stripe_price_annual is null and stripe_price_monthly is not null;
  res := res || jsonb_build_object('t', 'a new price needs a new Stripe price (old subscribers keep theirs)', 'ok', n = 1);
  select count(*) into n from public.audit_log where actor_id = sa and action = 'billing.plan_update';
  res := res || jsonb_build_object('t', 'plan changes are audited', 'ok', n = 2);
  perform public.billing_update_config('{"grace_days":5}');
  res := res || jsonb_build_object('t', 'the grace period is configurable', 'ok', (select grace_days from public.billing_config where id) = 5);
  begin perform public.billing_update_config('{"legacy_plans":{"free":"family_premium"}}'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'the legacy plan map cannot be changed from the app', 'ok', ok);
  perform public.billing_save_promotion('{"code":"welcome10","description":"10% off","percent_off":10,"plans":["family_basic"],"intervals":["year"]}');
  select count(*) into n from public.billing_promotions where code = 'WELCOME10';
  res := res || jsonb_build_object('t', 'a super admin can create a promotion', 'ok', n = 1);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'a promotion is not offered until it exists in Stripe', 'ok', not (public.billing_check_promotion('welcome10', 'family_basic', 'year') ->> 'valid')::boolean);
  reset role;
  perform public.billing_srv_set_promotion_ids(secret, sa, (select id from public.billing_promotions where code = 'WELCOME10'), 'coupon_welcome10', 'promo_TestWelcome10');
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'a synced promotion is valid for its plan and interval', 'ok', (public.billing_check_promotion(' Welcome10 ', 'family_basic', 'year') ->> 'valid')::boolean);
  res := res || jsonb_build_object('t', 'and not for others', 'ok', not (public.billing_check_promotion('welcome10', 'family_basic', 'month') ->> 'valid')::boolean
    and not (public.billing_check_promotion('welcome10', 'family_premium', 'year') ->> 'valid')::boolean);
  reset role;
  res := res || jsonb_build_object('t', 'the server gets the Stripe promotion code id', 'ok', public.billing_srv_promotion(secret, 'welcome10', 'family_basic', 'year') = 'promo_TestWelcome10');

  -- ---------------------------------------------------------------- webhook sync
  j := public.billing_srv_customer(secret, pa, 'cus_TestParentA1');
  res := res || jsonb_build_object('t', 'the server links a Stripe customer', 'ok', j ->> 'customer' = 'cus_TestParentA1' and (j ->> 'parent')::boolean);
  res := res || jsonb_build_object('t', 'a new event is not processed yet', 'ok', public.billing_srv_event(secret, 'evt_TestEvent001', 'x'));
  perform public.billing_srv_event(secret, 'evt_TestEvent001', 'customer.subscription.created', true);
  res := res || jsonb_build_object('t', 'a processed event is recognised (no double processing)', 'ok', not public.billing_srv_event(secret, 'evt_TestEvent001', 'x'));
  begin perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_TestParentA1', 'status', 'active', 'price', 'price_Unknown001', 'period_end', fut)); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a price SmartShare did not create is refused', 'ok', ok);
  begin perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_Stranger0001', 'status', 'active', 'price', 'price_TestBasicM1', 'period_end', fut)); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'an unknown customer is refused', 'ok', ok);
  begin perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestB000001', 'customer', 'cus_TestHijack01', 'user_hint', pa, 'status', 'active', 'price', 'price_TestPremM01', 'period_end', fut)); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'metadata cannot move a parent to another customer', 'ok', ok);
  j := public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_TestParentA1', 'status', 'active', 'price', 'price_TestBasicM1', 'period_end', fut, 'cancel_at_period_end', false));
  j := private.family_entitlement(pa);
  res := res || jsonb_build_object('t', 'an active Stripe subscription gives Family Basic monthly', 'ok', j ->> 'plan' = 'family_basic' and j ->> 'state' = 'active' and j ->> 'interval' = 'month');
  select count(*) into n from public.notifications where user_id = pa and title like 'Your plan: Family Basic%';
  res := res || jsonb_build_object('t', 'the parent is told their plan is active', 'ok', n = 1);
  res := res || jsonb_build_object('t', 'Basic covers the first two linked children', 'ok', private.child_covered(pa, s1) and private.child_covered(pa, s2) and not private.child_covered(pa, s3));
  -- A second delivery of the same state does not notify again.
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_TestParentA1', 'status', 'active', 'price', 'price_TestBasicM1', 'period_end', fut, 'cancel_at_period_end', false));
  select count(*) into n from public.notifications where user_id = pa and title like 'Your plan:%';
  res := res || jsonb_build_object('t', 'repeating a sync does not notify twice', 'ok', n = 1);

  perform public.billing_srv_invoice(secret, jsonb_build_object('id', 'in_TestInv00001', 'customer', 'cus_TestParentA1', 'subscription', 'sub_TestA000001', 'number', 'SSC-0001',
    'amount_due', 999, 'amount_paid', 999, 'currency', 'usd', 'status', 'paid', 'hosted_url', 'https://invoice.stripe.com/i/test', 'pdf_url', 'https://pay.stripe.com/invoice/test/pdf', 'created', past));
  begin perform public.billing_srv_invoice(secret, jsonb_build_object('id', 'in_TestInv00002', 'customer', 'cus_TestParentA1', 'status', 'paid', 'hosted_url', 'https://evil.example.com/x')); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'invoice links must point to Stripe', 'ok', ok);
  select count(*) into n from public.notifications where user_id = pa and title like 'Payment received%';
  res := res || jsonb_build_object('t', 'a paid invoice sends a receipt notice', 'ok', n = 1);

  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.billing_overview();
  res := res || jsonb_build_object('t', 'the parent sees their plan, renewal date and invoices', 'ok',
    j -> 'subscription' ->> 'plan' = 'family_basic' and j -> 'subscription' ->> 'current_period_end' is not null and jsonb_array_length(j -> 'invoices') = 1
    and (j -> 'invoices' -> 0 ->> 'hosted_url') like 'https://invoice.stripe.com/%');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pb, 'role', 'authenticated')::text, true); set local role authenticated;
  select count(*) into n from public.billing_invoices;
  res := res || jsonb_build_object('t', 'parents cannot see each other''s invoices', 'ok', n = 0 and jsonb_array_length(public.billing_overview() -> 'invoices') = 0);
  reset role;

  -- ---------------------------------------------------------------- plan enforcement (0022)
  perform set_config('request.jwt.claims', json_build_object('sub', pb, 'role', 'authenticated')::text, true); set local role authenticated;
  reset role;
  insert into public.parent_links (parent_id, student_id) values (pb, s3);
  perform set_config('request.jwt.claims', json_build_object('sub', pb, 'role', 'authenticated')::text, true); set local role authenticated;
  begin perform public.create_circle('Free circle', 'Math', '', tu, s3); ok := false; exception when others then get stacked diagnostics msg = message_text; ok := msg like '%plan doesn''t include%'; end;
  res := res || jsonb_build_object('t', 'a Free parent cannot create a Study Circle (and is told why)', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  c1 := public.create_circle('Circle one', 'Math', '', tu, s1);
  c2 := public.create_circle('Circle two', 'Reading', '', tu, s2);
  res := res || jsonb_build_object('t', 'a Basic parent can create two circles', 'ok', c1 is not null and c2 is not null);
  begin perform public.create_circle('Circle three', 'Science', '', tu, s1); ok := false; exception when others then get stacked diagnostics msg = message_text; ok := msg like '%includes 2 Study Circles%'; end;
  res := res || jsonb_build_object('t', 'the third circle is refused on Basic', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', tu, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'tutors still create their own circles without a family plan', 'ok', public.create_circle('Tutor circle', 'Math') is not null);
  reset role;
  -- Upgrade to Premium (immediate): limits lift; the uncovered child is now covered.
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_TestParentA1', 'status', 'active', 'price', 'price_TestPremY01', 'period_end', fut, 'cancel_at_period_end', false));
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'after upgrading to Premium the third circle and third child work', 'ok', public.create_circle('Circle three', 'Science', '', tu, s3) is not null);
  reset role;
  select m.code into mcode from public.study_circles c join public.meetings m on m.id = c.meeting_id where c.id = c1;
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'Premium parents can Watch Live', 'ok', public.watch_session(mcode) ->> 'status' = 'allowed');
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  res := res || jsonb_build_object('t', 'a covered teen gets the AI tutor on Premium', 'ok', (public.ai_tutor_begin() ->> 'ok')::boolean);
  reset role;

  -- Failed payment: grace keeps features; then expiry falls back to Free but keeps everything.
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_TestParentA1', 'status', 'past_due', 'price', 'price_TestPremY01', 'period_end', fut));
  j := private.family_entitlement(pa);
  res := res || jsonb_build_object('t', 'after a failed payment the plan stays on during the grace period', 'ok', j ->> 'state' = 'grace' and j ->> 'plan' = 'family_premium');
  select grace_until into ts from public.subscriptions where user_id = pa;
  res := res || jsonb_build_object('t', 'the grace period uses the configured days', 'ok', ts between now() + interval '5 days' - interval '1 minute' and now() + interval '5 days' + interval '1 minute');
  select count(*) into n from public.notifications where user_id = pa and title = 'Payment failed';
  res := res || jsonb_build_object('t', 'the parent is told the payment failed and their records are safe', 'ok', n = 1);

  -- Support staff: limited lookup and grace extension.
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated', 'aal', 'aal1')::text, true); set local role authenticated;
  begin perform public.billing_support_lookup('zz-' || pa || '@test.local'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'support lookup needs 2FA', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', ad, 'role', 'authenticated', 'aal', 'aal2')::text, true); set local role authenticated;
  j := public.billing_support_lookup('zz-' || pa || '@test.local');
  res := res || jsonb_build_object('t', 'support sees plan, status and invoice totals', 'ok', j -> 'subscription' ->> 'status' = 'past_due' and jsonb_array_length(j -> 'invoices') = 1);
  res := res || jsonb_build_object('t', 'but no invoice links or card details', 'ok', not (j::text like '%stripe.com%') and not (j::text like '%cus_%'));
  begin perform public.billing_support_extend_grace(pa, 30, 'Bank holiday delay'); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'support can extend grace by at most 14 days', 'ok', ok);
  begin perform public.billing_support_extend_grace(pa, 3, ''); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'a grace extension needs a reason', 'ok', ok);
  ts := public.billing_support_extend_grace(pa, 3, 'Card replaced by the bank');
  res := res || jsonb_build_object('t', 'support can extend the grace period (audited)', 'ok', ts > now() + interval '7 days'
    and exists (select 1 from public.audit_log where actor_id = ad and action = 'billing.grace_extend' and target_id = pa));
  begin update public.subscriptions set plan = 'family_premium', status = 'active' where user_id = pb; get diagnostics n = row_count; ok := n = 0; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'support cannot change plans or statuses', 'ok', ok);
  reset role;

  update public.subscriptions set grace_until = now() - interval '1 hour' where user_id = pa;
  j := private.family_entitlement(pa);
  res := res || jsonb_build_object('t', 'when grace ends the parent falls back to Free', 'ok', j ->> 'plan' = 'free' and j ->> 'state' = 'expired');
  select count(*) into n from public.study_circles where created_by = pa;
  res := res || jsonb_build_object('t', 'existing Study Circles are kept when a plan ends', 'ok', n = 3);
  select count(*) into n from public.circle_members where circle_id = c1 and student_id = s1 and status = 'active';
  res := res || jsonb_build_object('t', 'and so are the children''s memberships', 'ok', n = 1);
  perform set_config('request.jwt.claims', json_build_object('sub', pa, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.watch_session(mcode);
  res := res || jsonb_build_object('t', 'Watch Live is refused with reason "plan" after expiry', 'ok', j ->> 'status' = 'denied' and j ->> 'reason' = 'plan');
  begin perform public.create_circle('Circle four', 'Art', '', tu, s1); ok := false; exception when others then ok := true; end;
  res := res || jsonb_build_object('t', 'and new circles are refused', 'ok', ok);
  reset role;
  perform set_config('request.jwt.claims', json_build_object('sub', s1, 'role', 'authenticated')::text, true); set local role authenticated;
  j := public.ai_tutor_begin();
  res := res || jsonb_build_object('t', 'the AI tutor for a teen says "plan" when the family plan has ended', 'ok', not (j ->> 'ok')::boolean and j ->> 'reason' = 'plan');
  reset role;

  -- Cancelled at period end: still on until the date.
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000002', 'customer', 'cus_TestParentA1', 'status', 'active', 'price', 'price_TestBasicY1', 'period_end', fut, 'cancel_at_period_end', true));
  select count(*) into n from public.notifications where user_id = pa and title = 'Auto-renewal turned off';
  res := res || jsonb_build_object('t', 'turning off auto-renewal is confirmed to the parent', 'ok', n = 1);
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000001', 'customer', 'cus_TestParentA1', 'status', 'canceled', 'price', 'price_TestPremY01', 'period_end', past));
  res := res || jsonb_build_object('t', 'an event for an old, replaced subscription does not end the current one', 'ok', private.family_entitlement(pa) ->> 'plan' = 'family_basic');
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000002', 'customer', 'cus_TestParentA1', 'status', 'canceled', 'price', 'price_TestBasicY1', 'period_end', fut));
  j := private.family_entitlement(pa);
  res := res || jsonb_build_object('t', 'a cancelled plan keeps working until the period end', 'ok', j ->> 'state' = 'ending' and j ->> 'plan' = 'family_basic');

  -- Existing manual family subscribers keep Premium.
  insert into public.subscriptions (user_id, plan, status, renews_on, note) values (lg, 'family', 'active', current_date + 20, 'manual');
  j := private.family_entitlement(lg);
  res := res || jsonb_build_object('t', 'existing manual "family" subscribers are treated as Premium', 'ok', j ->> 'plan' = 'family_premium' and j ->> 'state' = 'active');

  -- Pending (deferred) changes
  perform public.billing_srv_set_pending(secret, pa, 'family_premium', 'month', now() + interval '30 days');
  select count(*) into n from public.subscriptions where user_id = pa and pending_plan = 'family_premium' and pending_interval = 'month';
  res := res || jsonb_build_object('t', 'a change at renewal is recorded as pending', 'ok', n = 1);
  perform public.billing_srv_sync(secret, jsonb_build_object('id', 'sub_TestA000002', 'customer', 'cus_TestParentA1', 'status', 'active', 'price', 'price_TestPremM01', 'period_end', fut));
  select count(*) into n from public.subscriptions where user_id = pa and pending_plan is null and plan = 'family_premium' and interval = 'month';
  res := res || jsonb_build_object('t', 'the pending change clears once Stripe applies it', 'ok', n = 1);

  -- Analytics
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated', 'aal', 'aal2')::text, true); set local role authenticated;
  j := public.billing_analytics();
  res := res || jsonb_build_object('t', 'super admins see paying families and recurring revenue', 'ok', (j ->> 'paying')::int >= 2 and (j ->> 'mrr_cents')::int >= 1999 * 2);
  reset role;

  res := res || jsonb_build_object('t', 'audit chain still verifies', 'ok', private.audit_verify() is null);
  raise exception 'TEST_RESULTS %', res;
end $$;
