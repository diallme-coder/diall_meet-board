-- Family billing: monthly and annual parent plans with Stripe Billing.
--
-- Plans: Free, Family Basic, Family Premium (prices, limits and features are set by a Super Admin).
-- Security model:
--   * Plans are public (pricing page). Only a Super Admin (with 2FA) changes prices, limits, features,
--     the grace period and promotions; every change is audited.
--   * Subscription state is written only by the server after it has verified a Stripe webhook signature
--     (functions billing_srv_*, protected by the server secret), or by a Super Admin by hand. Parents and
--     support staff can't set plans, statuses or entitlements.
--   * Card details never reach SmartShare: Stripe Checkout and the Stripe customer portal collect them.
--   * Entitlements are computed here (private.family_entitlement). The checks inside create_circle,
--     watch_session and ai_tutor_begin are in 0022_family_billing_enforcement.sql, applied at go-live
--     (the database is shared with the live site, so applying them changes live behaviour). Linking a child (consent and approvals)
--     is always free. Nothing is deleted when a plan ends: circles, members and records are kept; only new
--     paid actions are refused.
--   * Support staff (admin scope "support" or "families") see plan, status, renewal and invoice totals, and
--     can extend a payment grace period by up to 14 days. They can't change prices, plans or payments.

-- ================================================================= plans, settings, promotions
create table if not exists public.billing_plans (
  id text primary key check (id ~ '^[a-z0-9_]{2,30}$'),
  name text not null check (char_length(name) between 1 and 40),
  tagline text not null default '' check (char_length(tagline) <= 160),
  monthly_cents int not null check (monthly_cents between 0 and 1000000),
  annual_cents int not null check (annual_cents between 0 and 10000000),
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  max_circles int check (max_circles between 0 and 1000),    -- null: unlimited (the fair-use cap applies)
  max_children int check (max_children between 0 and 50),    -- children covered by paid features; null: all (fair-use cap)
  features jsonb not null default '[]'::jsonb check (jsonb_typeof(features) = 'array' and jsonb_array_length(features) <= 12),
  entitlements jsonb not null default '{}'::jsonb check (jsonb_typeof(entitlements) = 'object'),
  stripe_product_id text check (stripe_product_id ~ '^prod_[A-Za-z0-9]{6,64}$'),
  stripe_price_monthly text check (stripe_price_monthly ~ '^price_[A-Za-z0-9]{6,64}$'),
  stripe_price_annual text check (stripe_price_annual ~ '^price_[A-Za-z0-9]{6,64}$'),
  prices_synced_at timestamptz,
  active boolean not null default true,
  sort int not null default 100,
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.billing_plans enable row level security;
drop policy if exists "billing plans: everyone reads" on public.billing_plans;
create policy "billing plans: everyone reads" on public.billing_plans for select to anon, authenticated using (true);
revoke insert, update, delete, truncate on public.billing_plans from anon, authenticated;
grant select on public.billing_plans to anon, authenticated;

insert into public.billing_plans (id, name, tagline, monthly_cents, annual_cents, max_circles, max_children, features, entitlements, sort) values
  ('free', 'Free', 'Create your parent account and link your children.', 0, 0, 0, 0,
   '["Parent registration and profile","Link your children and give consent","Approve or decline tutor invitations"]',
   '{"create_circles":false,"tutor_invites":false,"live_monitoring":false,"progress_tracking":false,"advanced_reports":false,"ai_tutor":false,"multilingual":false,"auto_notifications":false}', 1),
  ('family_basic', 'Family Basic', 'For one or two children learning with a tutor.', 999, 9999, 2, 2,
   '["Up to 2 Study Circles","Up to 2 linked children","Invite approved tutors","Live parent monitoring (Watch Live)","Academic progress tracking"]',
   '{"create_circles":true,"tutor_invites":true,"live_monitoring":true,"progress_tracking":true,"advanced_reports":false,"ai_tutor":false,"multilingual":false,"auto_notifications":false}', 2),
  ('family_premium', 'Family Premium', 'Everything, for the whole family.', 1999, 19999, null, null,
   '["Unlimited Study Circles (fair use)","Multiple linked children","Advanced academic reports","AI Tutor (daily limits apply)","Multilingual learning tools","Automatic parent notifications"]',
   '{"create_circles":true,"tutor_invites":true,"live_monitoring":true,"progress_tracking":true,"advanced_reports":true,"ai_tutor":true,"multilingual":true,"auto_notifications":true}', 3)
on conflict (id) do nothing;

create table if not exists public.billing_config (
  id boolean primary key default true check (id),
  grace_days int not null default 7 check (grace_days between 0 and 60),
  fair_use_circles int not null default 25 check (fair_use_circles between 1 and 1000),
  fair_use_children int not null default 10 check (fair_use_children between 1 and 50),
  legacy_plans jsonb not null default '{"family":"family_premium"}'::jsonb check (jsonb_typeof(legacy_plans) = 'object'),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.billing_config (id) values (true) on conflict do nothing;
alter table public.billing_config enable row level security;
drop policy if exists "billing config: signed-in read" on public.billing_config;
create policy "billing config: signed-in read" on public.billing_config for select to authenticated using (true);
revoke insert, update, delete, truncate on public.billing_config from anon, authenticated;
grant select on public.billing_config to authenticated;

create table if not exists public.billing_promotions (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9_-]{3,30}$'),
  description text not null default '' check (char_length(description) <= 120),
  percent_off int check (percent_off between 1 and 100),
  amount_off_cents int check (amount_off_cents between 1 and 1000000),
  duration text not null default 'once' check (duration in ('once', 'repeating', 'forever')),
  duration_months int check (duration_months between 1 and 36),
  plans text[] not null default '{}',
  intervals text[] not null default '{}' check (intervals <@ array['month', 'year']::text[]),
  max_redemptions int check (max_redemptions between 1 and 100000),
  expires_at timestamptz,
  active boolean not null default true,
  stripe_coupon_id text check (stripe_coupon_id ~ '^[A-Za-z0-9_-]{3,64}$'),
  stripe_promotion_code_id text check (stripe_promotion_code_id ~ '^promo_[A-Za-z0-9]{6,64}$'),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((percent_off is null) <> (amount_off_cents is null)),
  check ((duration = 'repeating') = (duration_months is not null))
);
alter table public.billing_promotions enable row level security;
drop policy if exists "billing promotions: super admin reads" on public.billing_promotions;
create policy "billing promotions: super admin reads" on public.billing_promotions for select to authenticated using (public.has_role('super_admin'));
revoke insert, update, delete, truncate on public.billing_promotions from anon, authenticated;
grant select on public.billing_promotions to authenticated;

-- Every Stripe price ever used, so subscribers on an older price still map to the right plan.
create table if not exists private.billing_prices (
  price_id text primary key check (price_id ~ '^price_[A-Za-z0-9]{6,64}$'),
  plan_id text not null references public.billing_plans (id),
  interval text not null check (interval in ('month', 'year')),
  amount_cents int not null,
  created_at timestamptz not null default now()
);
create table if not exists private.billing_customers (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  stripe_customer_id text not null unique check (stripe_customer_id ~ '^cus_[A-Za-z0-9]{6,64}$'),
  created_at timestamptz not null default now()
);
create table if not exists private.billing_events (
  id text primary key check (id ~ '^evt_[A-Za-z0-9]{6,80}$'),
  type text not null,
  received_at timestamptz not null default now()
);

-- ================================================================= subscriptions (existing rows kept)
do $$ declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.subscriptions'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%' loop
    execute format('alter table public.subscriptions drop constraint %I', c);
  end loop;
end $$;
alter table public.subscriptions add constraint subscriptions_status_check
  check (status in ('active', 'trial', 'cancelled', 'past_due', 'incomplete', 'expired'));
alter table public.subscriptions add column if not exists interval text check (interval in ('month', 'year'));
alter table public.subscriptions add column if not exists provider text not null default 'manual' check (provider in ('manual', 'stripe'));
alter table public.subscriptions add column if not exists stripe_subscription_id text unique check (stripe_subscription_id ~ '^sub_[A-Za-z0-9]{6,64}$');
alter table public.subscriptions add column if not exists current_period_end timestamptz;
alter table public.subscriptions add column if not exists cancel_at_period_end boolean not null default false;
alter table public.subscriptions add column if not exists pending_plan text;
alter table public.subscriptions add column if not exists pending_interval text check (pending_interval in ('month', 'year'));
alter table public.subscriptions add column if not exists pending_at timestamptz;
alter table public.subscriptions add column if not exists past_due_since timestamptz;
alter table public.subscriptions add column if not exists grace_until timestamptz;
alter table public.subscriptions add column if not exists created_at timestamptz not null default now();

create table if not exists public.billing_invoices (
  id text primary key check (id ~ '^in_[A-Za-z0-9]{6,80}$'),
  user_id uuid not null references public.profiles (id) on delete cascade,
  stripe_subscription_id text,
  number text check (char_length(number) <= 60),
  description text not null default '' check (char_length(description) <= 200),
  amount_due int not null default 0,
  amount_paid int not null default 0,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  status text not null check (status in ('draft', 'open', 'paid', 'void', 'uncollectible')),
  hosted_url text check (hosted_url ~ '^https://([a-z0-9-]+\.)*stripe\.com/[^\s<>"]*$'),
  pdf_url text check (pdf_url ~ '^https://([a-z0-9-]+\.)*stripe\.com/[^\s<>"]*$'),
  period_start timestamptz,
  period_end timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists billing_invoices_user on public.billing_invoices (user_id, created_at desc);
alter table public.billing_invoices enable row level security;
drop policy if exists "billing invoices: own read" on public.billing_invoices;
create policy "billing invoices: own read" on public.billing_invoices for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete, truncate on public.billing_invoices from anon, authenticated;
grant select on public.billing_invoices to authenticated;

-- ================================================================= entitlements
create or replace function private.family_entitlement(_uid uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s public.subscriptions; cfg public.billing_config; pid text; st text := 'none'; p public.billing_plans; gu timestamptz;
begin
  select * into cfg from public.billing_config where id;
  select * into s from public.subscriptions where user_id = _uid;
  if found then
    pid := coalesce(cfg.legacy_plans ->> s.plan, s.plan);
    if s.status in ('active', 'trial') then st := 'active';
    elsif s.status = 'past_due' then
      gu := coalesce(s.grace_until, s.past_due_since + make_interval(days => cfg.grace_days), now() + make_interval(days => cfg.grace_days));
      st := case when gu > now() then 'grace' else 'expired' end;
    elsif s.status = 'cancelled' and s.current_period_end > now() then st := 'ending';
    else st := 'expired';
    end if;
  end if;
  select * into p from public.billing_plans where id = case when st in ('active', 'grace', 'ending') then pid else 'free' end;
  if not found then select * into p from public.billing_plans where id = 'free'; end if;
  return jsonb_build_object('plan', p.id, 'name', p.name, 'state', st, 'subscribed_plan', s.plan, 'interval', s.interval,
    'max_circles', coalesce(p.max_circles, cfg.fair_use_circles), 'unlimited_circles', p.max_circles is null,
    'max_children', coalesce(p.max_children, cfg.fair_use_children), 'all_children', p.max_children is null,
    'entitlements', p.entitlements, 'grace_until', case when st = 'grace' then gu end);
end $$;

create or replace function private.family_can(_uid uuid, _feature text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((private.family_entitlement(_uid) -> 'entitlements' ->> _feature)::boolean, false);
$$;

-- A plan covers a parent's first N linked children (in the order they were linked).
create or replace function private.child_covered(_parent uuid, _child uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from (
      select l.student_id from public.parent_links l where l.parent_id = _parent
       order by l.created_at, l.student_id
       limit greatest(coalesce((private.family_entitlement(_parent) ->> 'max_children')::int, 0), 0)) x
    where x.student_id = _child);
$$;

-- The caller's own plan and what it allows.
create or replace function public.my_entitlement()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when (select auth.uid()) is null then null else private.family_entitlement((select auth.uid())) end;
$$;
revoke execute on function public.my_entitlement() from public, anon;
grant execute on function public.my_entitlement() to authenticated;

-- ================================================================= parent view
create or replace function public.billing_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.subscriptions; cfg public.billing_config; e jsonb;
begin
  if uid is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  select * into cfg from public.billing_config where id;
  select * into s from public.subscriptions where user_id = uid;
  e := private.family_entitlement(uid);
  return jsonb_build_object(
    'entitlement', e,
    'subscription', case when s.user_id is null then null else jsonb_build_object('plan', s.plan, 'interval', s.interval, 'status', s.status, 'provider', s.provider,
      'current_period_end', coalesce(s.current_period_end, s.renews_on::timestamptz), 'cancel_at_period_end', s.cancel_at_period_end,
      'pending_plan', s.pending_plan, 'pending_interval', s.pending_interval, 'pending_at', s.pending_at, 'grace_until', e -> 'grace_until', 'seats', s.seats) end,
    'plans', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'tagline', p.tagline, 'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents,
                'currency', p.currency, 'max_circles', p.max_circles, 'max_children', p.max_children, 'features', p.features, 'entitlements', p.entitlements,
                'ready', p.monthly_cents = 0 or (p.stripe_price_monthly is not null and p.stripe_price_annual is not null)) order by p.sort), '[]'::jsonb)
              from public.billing_plans p where p.active),
    'usage', jsonb_build_object(
      'circles', (select count(*) from public.study_circles c where c.created_by = uid and c.tutor_id <> uid),
      'children', (select count(*) from public.parent_links where parent_id = uid),
      'covered', (select coalesce(jsonb_agg(x.student_id), '[]'::jsonb) from (select l.student_id from public.parent_links l where l.parent_id = uid
                   order by l.created_at, l.student_id limit greatest((e ->> 'max_children')::int, 0)) x)),
    'config', jsonb_build_object('grace_days', cfg.grace_days, 'fair_use_circles', cfg.fair_use_circles),
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'number', i.number, 'description', i.description, 'amount_due', i.amount_due, 'amount_paid', i.amount_paid,
                'currency', i.currency, 'status', i.status, 'hosted_url', i.hosted_url, 'pdf_url', i.pdf_url, 'period_start', i.period_start, 'period_end', i.period_end,
                'paid_at', i.paid_at, 'created_at', i.created_at) order by i.created_at desc), '[]'::jsonb)
                from (select * from public.billing_invoices where user_id = uid order by created_at desc limit 36) i));
end $$;
revoke execute on function public.billing_overview() from public, anon;
grant execute on function public.billing_overview() to authenticated;

-- When card payments aren't set up yet, a parent can still ask the team for a plan.
create or replace function public.billing_request(_plan text, _interval text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans;
begin
  if not public.is_active_user() or not public.has_role('parent') then raise exception 'Only parents can choose a family plan.' using errcode = '42501'; end if;
  select * into p from public.billing_plans where id = _plan and active and monthly_cents > 0;
  if not found then raise exception 'That plan is no longer offered.'; end if;
  if _interval not in ('month', 'year') then raise exception 'Choose monthly or annual billing.'; end if;
  return public.open_ticket('Plan request: ' || p.name || case when _interval = 'year' then ' (annual)' else ' (monthly)' end, 'billing',
    'I would like the ' || p.name || ' plan, billed ' || case when _interval = 'year' then 'annually: ' || private.money(p.annual_cents, p.currency) || ' per year'
    else 'monthly: ' || private.money(p.monthly_cents, p.currency) || ' per month' end || '. Please tell me how to pay.');
end $$;
revoke execute on function public.billing_request(text, text) from public, anon;
grant execute on function public.billing_request(text, text) to authenticated;

-- A parent checks a promotion code before checkout (the server checks it again).
create or replace function private.promotion_ok(_r public.billing_promotions, _plan text, _interval text)
returns boolean language sql stable set search_path = '' as $$
  select _r.active and (_r.expires_at is null or _r.expires_at > now())
     and (cardinality(_r.plans) = 0 or _plan = any (_r.plans)) and (cardinality(_r.intervals) = 0 or _interval = any (_r.intervals));
$$;
create or replace function public.billing_check_promotion(_code text, _plan text, _interval text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.billing_promotions;
begin
  if (select auth.uid()) is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  select * into r from public.billing_promotions where code = upper(btrim(coalesce(_code, '')));
  if not found or not private.promotion_ok(r, _plan, _interval) or r.stripe_promotion_code_id is null then
    return jsonb_build_object('valid', false);
  end if;
  return jsonb_build_object('valid', true, 'code', r.code, 'description', r.description, 'percent_off', r.percent_off, 'amount_off_cents', r.amount_off_cents,
    'duration', r.duration, 'duration_months', r.duration_months);
end $$;
revoke execute on function public.billing_check_promotion(text, text, text) from public, anon;
grant execute on function public.billing_check_promotion(text, text, text) to authenticated;

-- ================================================================= Super Admin
create or replace function private.require_super_mfa()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  if not public.is_mfa() then raise exception 'Use two-factor authentication in this session to change billing.' using errcode = '42501'; end if;
end $$;

create or replace function public.billing_update_plan(_plan text, _patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans; k text; f jsonb; ents jsonb; known text[] := array['create_circles', 'tutor_invites', 'live_monitoring', 'progress_tracking', 'advanced_reports', 'ai_tutor', 'multilingual', 'auto_notifications'];
  m int; a int;
begin
  perform private.require_super_mfa();
  select * into p from public.billing_plans where id = _plan for update;
  if not found then raise exception 'Plan not found.'; end if;
  if _patch is null or jsonb_typeof(_patch) <> 'object' then raise exception 'Nothing to save.'; end if;
  for k in select jsonb_object_keys(_patch) loop
    if k not in ('name', 'tagline', 'monthly_cents', 'annual_cents', 'max_circles', 'max_children', 'features', 'entitlements', 'active') then raise exception 'Unknown field: %', k; end if;
  end loop;
  m := coalesce((_patch ->> 'monthly_cents')::int, p.monthly_cents);
  a := coalesce((_patch ->> 'annual_cents')::int, p.annual_cents);
  if _plan = 'free' and (m <> 0 or a <> 0) then raise exception 'The Free plan stays free.'; end if;
  if _plan = 'free' and _patch ? 'active' and not (_patch ->> 'active')::boolean then raise exception 'The Free plan can''t be turned off.'; end if;
  if _plan <> 'free' and (m <= 0 or a <= 0) then raise exception 'Paid plans need a monthly and an annual price.'; end if;
  if _patch ? 'features' then
    if jsonb_typeof(_patch -> 'features') <> 'array' or jsonb_array_length(_patch -> 'features') > 12 then raise exception 'List up to 12 features.'; end if;
    for f in select * from jsonb_array_elements(_patch -> 'features') loop
      if jsonb_typeof(f) <> 'string' or char_length(f #>> '{}') not between 1 and 80 or private.studio_unsafe(f) then raise exception 'Each feature must be short plain text.'; end if;
    end loop;
  end if;
  ents := p.entitlements;
  if _patch ? 'entitlements' then
    if jsonb_typeof(_patch -> 'entitlements') <> 'object' then raise exception 'Bad features.'; end if;
    for k in select jsonb_object_keys(_patch -> 'entitlements') loop
      if not (k = any (known)) or jsonb_typeof(_patch -> 'entitlements' -> k) <> 'boolean' then raise exception 'Unknown feature switch: %', k; end if;
    end loop;
    ents := ents || (_patch -> 'entitlements');
  end if;
  update public.billing_plans set
    name = case when _patch ? 'name' then left(btrim(_patch ->> 'name'), 40) else name end,
    tagline = case when _patch ? 'tagline' then left(btrim(coalesce(_patch ->> 'tagline', '')), 160) else tagline end,
    monthly_cents = m, annual_cents = a,
    max_circles = case when _patch ? 'max_circles' then nullif(_patch ->> 'max_circles', '')::int else max_circles end,
    max_children = case when _patch ? 'max_children' then nullif(_patch ->> 'max_children', '')::int else max_children end,
    features = case when _patch ? 'features' then _patch -> 'features' else features end,
    entitlements = ents,
    active = case when _patch ? 'active' then (_patch ->> 'active')::boolean else active end,
    -- A new price needs a new Stripe price (Stripe prices can't change). Existing subscribers keep theirs.
    stripe_price_monthly = case when m <> p.monthly_cents then null else stripe_price_monthly end,
    stripe_price_annual = case when a <> p.annual_cents then null else stripe_price_annual end,
    prices_synced_at = case when m <> p.monthly_cents or a <> p.annual_cents then null else prices_synced_at end,
    updated_by = (select auth.uid()), updated_at = now()
  where id = _plan;
  perform public.audit('billing.plan_update', null, jsonb_build_object('plan', _plan, 'fields', (select jsonb_agg(x) from jsonb_object_keys(_patch) x),
    'monthly_cents', jsonb_build_array(p.monthly_cents, m), 'annual_cents', jsonb_build_array(p.annual_cents, a)));
end $$;
revoke execute on function public.billing_update_plan(text, jsonb) from public, anon;
grant execute on function public.billing_update_plan(text, jsonb) to authenticated;

create or replace function public.billing_update_config(_patch jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text;
begin
  perform private.require_super_mfa();
  for k in select jsonb_object_keys(coalesce(_patch, '{}'::jsonb)) loop
    if k not in ('grace_days', 'fair_use_circles', 'fair_use_children') then raise exception 'Unknown setting: %', k; end if;
  end loop;
  update public.billing_config set
    grace_days = coalesce((_patch ->> 'grace_days')::int, grace_days),
    fair_use_circles = coalesce((_patch ->> 'fair_use_circles')::int, fair_use_circles),
    fair_use_children = coalesce((_patch ->> 'fair_use_children')::int, fair_use_children),
    updated_by = (select auth.uid()), updated_at = now() where id;
  perform public.audit('billing.config_update', null, coalesce(_patch, '{}'::jsonb));
end $$;
revoke execute on function public.billing_update_config(jsonb) from public, anon;
grant execute on function public.billing_update_config(jsonb) to authenticated;

create or replace function public.billing_save_promotion(_p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare nid uuid;
begin
  perform private.require_super_mfa();
  insert into public.billing_promotions (code, description, percent_off, amount_off_cents, duration, duration_months, plans, intervals, max_redemptions, expires_at, created_by)
  values (upper(btrim(_p ->> 'code')), left(coalesce(_p ->> 'description', ''), 120), nullif(_p ->> 'percent_off', '')::int, nullif(_p ->> 'amount_off_cents', '')::int,
          coalesce(nullif(_p ->> 'duration', ''), 'once'), nullif(_p ->> 'duration_months', '')::int,
          coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(_p -> 'plans', '[]')) x where x in (select id from public.billing_plans where monthly_cents > 0)), '{}'),
          coalesce((select array_agg(x) from jsonb_array_elements_text(coalesce(_p -> 'intervals', '[]')) x), '{}'),
          nullif(_p ->> 'max_redemptions', '')::int, nullif(_p ->> 'expires_at', '')::timestamptz, (select auth.uid()))
  returning id into nid;
  perform public.audit('billing.promotion_create', null, jsonb_build_object('promotion', nid, 'code', upper(btrim(_p ->> 'code'))));
  return nid;
end $$;
revoke execute on function public.billing_save_promotion(jsonb) from public, anon;
grant execute on function public.billing_save_promotion(jsonb) to authenticated;

create or replace function public.billing_set_promotion_active(_id uuid, _active boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_super_mfa();
  update public.billing_promotions set active = _active, updated_at = now() where id = _id;
  if not found then raise exception 'Promotion not found.'; end if;
  perform public.audit('billing.promotion_' || case when _active then 'on' else 'off' end, null, jsonb_build_object('promotion', _id));
end $$;
revoke execute on function public.billing_set_promotion_active(uuid, boolean) from public, anon;
grant execute on function public.billing_set_promotion_active(uuid, boolean) to authenticated;

-- Analytics: counts and recurring revenue at current list prices (annual plans counted as 1/12 a month).
create or replace function public.billing_analytics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  return (
    with subs as (
      select s.*, (private.family_entitlement(s.user_id)) as e, coalesce(cfg.legacy_plans ->> s.plan, s.plan) as eff
        from public.subscriptions s, public.billing_config cfg
       where cfg.id and coalesce(cfg.legacy_plans ->> s.plan, s.plan) in (select id from public.billing_plans)),
    paying as (select x.*, p.monthly_cents, p.annual_cents from subs x join public.billing_plans p on p.id = x.e ->> 'plan' where x.e ->> 'state' in ('active', 'grace', 'ending') and p.monthly_cents > 0)
    select jsonb_build_object(
      'paying', (select count(*) from paying),
      'by_plan', (select coalesce(jsonb_object_agg(k, n), '{}'::jsonb) from (select (e ->> 'plan') || ':' || coalesce(interval, 'month') k, count(*) n from paying group by 1) a),
      'by_status', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (select status, count(*) n from subs group by 1) b),
      'mrr_cents', (select coalesce(sum(case when interval = 'year' then round(annual_cents / 12.0) else monthly_cents end), 0) from paying),
      'annual_share', (select round(100.0 * count(*) filter (where interval = 'year') / greatest(count(*), 1)) from paying),
      'renewals_off', (select count(*) from paying where cancel_at_period_end),
      'past_due', (select count(*) from subs where status = 'past_due'),
      'new_30d', (select count(*) from paying where created_at > now() - interval '30 days'),
      'ended_30d', (select count(*) from subs where status in ('cancelled', 'expired') and updated_at > now() - interval '30 days'),
      'currency', (select currency from public.billing_plans where id = 'family_basic')));
end $$;
revoke execute on function public.billing_analytics() from public, anon;
grant execute on function public.billing_analytics() to authenticated;

-- ================================================================= support (limited)
create or replace function private.billing_support_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_staff() and (private.admin_can('support') or private.admin_can('families'));
$$;
create or replace function public.billing_support_lookup(_email text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid; s public.subscriptions;
begin
  if not private.billing_support_ok() then raise exception 'Your account can''t look up subscriptions.' using errcode = '42501'; end if;
  select id into uid from public.profiles where lower(email) = lower(btrim(coalesce(_email, '')));
  if uid is null then return null; end if;
  select * into s from public.subscriptions where user_id = uid;
  perform public.audit('billing.support_lookup', uid, '{}'::jsonb);
  return jsonb_build_object('user_id', uid, 'name', (select full_name from public.profiles where id = uid), 'entitlement', private.family_entitlement(uid),
    'subscription', case when s.user_id is null then null else jsonb_build_object('plan', s.plan, 'interval', s.interval, 'status', s.status, 'provider', s.provider,
      'current_period_end', s.current_period_end, 'cancel_at_period_end', s.cancel_at_period_end, 'pending_plan', s.pending_plan, 'pending_at', s.pending_at,
      'past_due_since', s.past_due_since, 'grace_until', s.grace_until) end,
    -- Totals and status only: no invoice links (they show billing details) and no payment methods.
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('number', i.number, 'amount_due', i.amount_due, 'amount_paid', i.amount_paid, 'currency', i.currency,
                 'status', i.status, 'created_at', i.created_at) order by i.created_at desc), '[]'::jsonb)
                 from (select * from public.billing_invoices where user_id = uid order by created_at desc limit 12) i));
end $$;
revoke execute on function public.billing_support_lookup(text) from public, anon;
grant execute on function public.billing_support_lookup(text) to authenticated;

create or replace function public.billing_support_extend_grace(_user uuid, _days int, _reason text)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; cfg public.billing_config; base timestamptz; nu timestamptz;
begin
  if not private.billing_support_ok() then raise exception 'Your account can''t change grace periods.' using errcode = '42501'; end if;
  if _days is null or _days not between 1 and 14 then raise exception 'Extend by 1 to 14 days.'; end if;
  if char_length(btrim(coalesce(_reason, ''))) < 5 then raise exception 'Give a short reason (it is written to the audit log).'; end if;
  select * into cfg from public.billing_config where id;
  select * into s from public.subscriptions where user_id = _user for update;
  if not found or s.status <> 'past_due' then raise exception 'Only a subscription with a failed payment has a grace period.'; end if;
  base := greatest(now(), coalesce(s.grace_until, s.past_due_since + make_interval(days => cfg.grace_days)));
  nu := base + make_interval(days => _days);
  if nu > coalesce(s.past_due_since, now()) + make_interval(days => cfg.grace_days + 30) then raise exception 'Grace can''t go past 30 extra days. Ask a Super Admin.'; end if;
  update public.subscriptions set grace_until = nu, updated_at = now() where user_id = _user;
  perform public.audit('billing.grace_extend', _user, jsonb_build_object('days', _days, 'until', nu, 'reason', left(btrim(_reason), 200)));
  perform private.notify(_user, 'account', 'More time to update your payment', 'Your paid features stay on until ' || to_char(nu at time zone 'UTC', 'Mon DD, YYYY') || '. Update your payment method in Payments.', '#parent/payments', null, null);
  return nu;
end $$;
revoke execute on function public.billing_support_extend_grace(uuid, int, text) from public, anon;
grant execute on function public.billing_support_extend_grace(uuid, int, text) to authenticated;

-- ================================================================= server only (Stripe), protected by the server secret
create or replace function private.billing_srv_check(_secret text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
end $$;

create or replace function public.billing_srv_plans(_secret text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.billing_srv_check(_secret);
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'monthly_cents', monthly_cents, 'annual_cents', annual_cents, 'currency', currency, 'active', active,
            'sort', sort, 'product', stripe_product_id, 'price_month', stripe_price_monthly, 'price_year', stripe_price_annual) order by sort), '[]'::jsonb) from public.billing_plans);
end $$;

-- Who is this user for billing, and (optionally) remember their Stripe customer.
create or replace function public.billing_srv_customer(_secret text, _user uuid, _customer text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.subscriptions; cust text;
begin
  perform private.billing_srv_check(_secret);
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'User not found.'; end if;
  if _customer is not null then
    insert into private.billing_customers (user_id, stripe_customer_id) values (_user, _customer)
    on conflict (user_id) do update set stripe_customer_id = excluded.stripe_customer_id;
  end if;
  select stripe_customer_id into cust from private.billing_customers where user_id = _user;
  select * into s from public.subscriptions where user_id = _user;
  return jsonb_build_object('customer', cust, 'email', (select email from public.profiles where id = _user), 'name', (select full_name from public.profiles where id = _user),
    'parent', private.user_has_role(_user, 'parent') and (select status from public.profiles where id = _user) = 'active',
    'super_admin', private.user_has_role(_user, 'super_admin'),
    'subscription', s.stripe_subscription_id, 'status', s.status, 'plan', s.plan, 'interval', s.interval, 'provider', s.provider,
    'current_period_end', s.current_period_end, 'pending_plan', s.pending_plan);
end $$;

create or replace function public.billing_srv_event(_secret text, _id text, _type text, _mark boolean default false)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  perform private.billing_srv_check(_secret);
  if _mark then
    insert into private.billing_events (id, type) values (_id, left(_type, 80)) on conflict do nothing;
    return true;
  end if;
  return not exists (select 1 from private.billing_events where id = _id);  -- true: not processed yet
end $$;

-- Apply a Stripe subscription object (already verified by the server). _s keys:
-- id, customer, user_hint, status, cancel_at_period_end, period_end (unix), price, created (unix).
create or replace function public.billing_srv_sync(_secret text, _s jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid; pr private.billing_prices; old public.subscriptions; cfg public.billing_config; st text; pend timestamptz; nm text;
begin
  perform private.billing_srv_check(_secret);
  select * into cfg from public.billing_config where id;
  select user_id into uid from private.billing_customers where stripe_customer_id = _s ->> 'customer';
  if uid is null and coalesce(_s ->> 'user_hint', '') ~ '^[0-9a-f-]{36}$' and exists (select 1 from public.profiles where id = (_s ->> 'user_hint')::uuid)
     and not exists (select 1 from private.billing_customers where user_id = (_s ->> 'user_hint')::uuid) then
    uid := (_s ->> 'user_hint')::uuid;
    insert into private.billing_customers (user_id, stripe_customer_id) values (uid, _s ->> 'customer');
  end if;
  if uid is null then raise exception 'Unknown customer.'; end if;
  select * into pr from private.billing_prices where price_id = _s ->> 'price';
  if not found then raise exception 'Unknown price.'; end if;
  st := case _s ->> 'status' when 'active' then 'active' when 'trialing' then 'trial' when 'past_due' then 'past_due' when 'unpaid' then 'expired'
                             when 'canceled' then 'cancelled' when 'incomplete' then 'incomplete' when 'incomplete_expired' then 'expired' when 'paused' then 'expired' else null end;
  if st is null then raise exception 'Unknown status.'; end if;
  pend := case when (_s ->> 'period_end') ~ '^\d{9,11}$' then to_timestamp((_s ->> 'period_end')::bigint) end;
  select * into old from public.subscriptions where user_id = uid for update;
  -- An event for an older, replaced subscription mustn't overwrite the current one.
  if old.stripe_subscription_id is not null and old.stripe_subscription_id <> _s ->> 'id' and old.status in ('active', 'trial', 'past_due') and st in ('cancelled', 'expired') then
    return jsonb_build_object('user', uid, 'ignored', true);
  end if;
  insert into public.subscriptions (user_id, plan, status, interval, provider, stripe_subscription_id, current_period_end, cancel_at_period_end, renews_on, note, updated_at)
  values (uid, pr.plan_id, st, pr.interval, 'stripe', _s ->> 'id', pend, coalesce((_s ->> 'cancel_at_period_end')::boolean, false), pend::date, 'Stripe', now())
  on conflict (user_id) do update set plan = excluded.plan, status = excluded.status, interval = excluded.interval, provider = 'stripe',
    stripe_subscription_id = excluded.stripe_subscription_id, current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
    renews_on = excluded.renews_on, updated_at = now(), updated_by = null;
  update public.subscriptions set
    past_due_since = case when st = 'past_due' then coalesce(past_due_since, now()) else null end,
    grace_until = case when st = 'past_due' then coalesce(grace_until, coalesce(past_due_since, now()) + make_interval(days => cfg.grace_days)) else null end,
    pending_plan = case when pending_plan = pr.plan_id and pending_interval = pr.interval then null else pending_plan end,
    pending_interval = case when pending_plan = pr.plan_id and pending_interval = pr.interval then null else pending_interval end,
    pending_at = case when pending_plan = pr.plan_id and pending_interval = pr.interval then null else pending_at end
  where user_id = uid;
  -- Tell the parent about changes that matter to them.
  select name into nm from public.billing_plans where id = pr.plan_id;
  if old.user_id is null or old.status is distinct from st or old.plan is distinct from pr.plan_id or old.interval is distinct from pr.interval then
    if st in ('active', 'trial') and (old.status is distinct from st or old.plan is distinct from pr.plan_id or old.interval is distinct from pr.interval) then
      perform private.notify(uid, 'account', 'Your plan: ' || nm || case when pr.interval = 'year' then ' (annual)' else ' (monthly)' end, 'Thank you! Your plan is active.', '#parent/payments', null, 'billing:' || (_s ->> 'id') || ':' || st || ':' || pr.price_id);
    elsif st = 'past_due' then
      perform private.notify(uid, 'account', 'Payment failed', 'We couldn''t take your payment for ' || nm || '. Update your payment method by ' ||
        to_char(coalesce((select grace_until from public.subscriptions where user_id = uid), now()) at time zone 'UTC', 'Mon DD, YYYY') || ' to keep your paid features. Your Study Circles and records are safe.', '#parent/payments', null, 'billing:' || (_s ->> 'id') || ':past_due');
    elsif st in ('cancelled', 'expired') then
      perform private.notify(uid, 'account', 'Your ' || nm || ' plan has ended', 'Your Study Circles, children''s records and invoices are kept. You can subscribe again at any time.', '#parent/payments', null, 'billing:' || (_s ->> 'id') || ':ended');
    end if;
  end if;
  if coalesce(old.cancel_at_period_end, false) is distinct from coalesce((_s ->> 'cancel_at_period_end')::boolean, false) and st in ('active', 'trial') then
    perform private.notify(uid, 'account', case when (_s ->> 'cancel_at_period_end')::boolean then 'Auto-renewal turned off' else 'Auto-renewal turned back on' end,
      case when (_s ->> 'cancel_at_period_end')::boolean then 'Your ' || nm || ' plan stays active until ' || to_char(pend at time zone 'UTC', 'Mon DD, YYYY') || ', then ends.' else 'Your ' || nm || ' plan will renew on ' || to_char(pend at time zone 'UTC', 'Mon DD, YYYY') || '.' end,
      '#parent/payments', null, 'billing:' || (_s ->> 'id') || ':cape:' || (_s ->> 'cancel_at_period_end') || ':' || coalesce(_s ->> 'period_end', ''));
  end if;
  insert into public.audit_log (actor_id, action, target_id, details)
  values (null, 'billing.sync', uid, jsonb_build_object('outcome', 'success', 'plan', pr.plan_id, 'interval', pr.interval, 'status', st, 'cancel_at_period_end', (_s ->> 'cancel_at_period_end')::boolean));
  return jsonb_build_object('user', uid, 'plan', pr.plan_id, 'interval', pr.interval, 'status', st);
end $$;

-- A change that takes effect at renewal (scheduled in Stripe); cleared by the next sync that applies it.
create or replace function public.billing_srv_set_pending(_secret text, _user uuid, _plan text, _interval text, _at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.billing_srv_check(_secret);
  if _plan is not null and not exists (select 1 from public.billing_plans where id = _plan) then raise exception 'Unknown plan.'; end if;
  update public.subscriptions set pending_plan = _plan, pending_interval = case when _plan is null then null else _interval end,
         pending_at = case when _plan is null then null else _at end, updated_at = now() where user_id = _user;
  insert into public.audit_log (actor_id, action, target_id, details)
  values (_user, case when _plan is null then 'billing.change_cancel' else 'billing.change_scheduled' end, _user, jsonb_build_object('outcome', 'success', 'plan', _plan, 'interval', _interval, 'at', _at));
end $$;

create or replace function public.billing_srv_audit(_secret text, _actor uuid, _action text, _details jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.billing_srv_check(_secret);
  if _action !~ '^billing\.[a-z_]{3,40}$' then raise exception 'Bad action.'; end if;
  insert into public.audit_log (actor_id, action, target_id, details) values (_actor, _action, _actor, jsonb_build_object('outcome', 'success') || coalesce(_details, '{}'::jsonb));
end $$;

create or replace function public.billing_srv_invoice(_secret text, _i jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid; st text; old text;
begin
  perform private.billing_srv_check(_secret);
  select user_id into uid from private.billing_customers where stripe_customer_id = _i ->> 'customer';
  if uid is null then raise exception 'Unknown customer.'; end if;
  st := _i ->> 'status';
  if st not in ('draft', 'open', 'paid', 'void', 'uncollectible') then raise exception 'Unknown invoice status.'; end if;
  select status into old from public.billing_invoices where id = _i ->> 'id';
  insert into public.billing_invoices (id, user_id, stripe_subscription_id, number, description, amount_due, amount_paid, currency, status, hosted_url, pdf_url, period_start, period_end, paid_at, created_at)
  values (_i ->> 'id', uid, _i ->> 'subscription', left(_i ->> 'number', 60), left(coalesce(_i ->> 'description', ''), 200),
          coalesce((_i ->> 'amount_due')::int, 0), coalesce((_i ->> 'amount_paid')::int, 0), upper(coalesce(_i ->> 'currency', 'usd')), st,
          nullif(_i ->> 'hosted_url', ''), nullif(_i ->> 'pdf_url', ''),
          case when (_i ->> 'period_start') ~ '^\d{9,11}$' then to_timestamp((_i ->> 'period_start')::bigint) end,
          case when (_i ->> 'period_end') ~ '^\d{9,11}$' then to_timestamp((_i ->> 'period_end')::bigint) end,
          case when st = 'paid' then now() end,
          case when (_i ->> 'created') ~ '^\d{9,11}$' then to_timestamp((_i ->> 'created')::bigint) else now() end)
  on conflict (id) do update set number = excluded.number, amount_due = excluded.amount_due, amount_paid = excluded.amount_paid, status = excluded.status,
    hosted_url = excluded.hosted_url, pdf_url = excluded.pdf_url, paid_at = case when excluded.status = 'paid' then coalesce(public.billing_invoices.paid_at, now()) else public.billing_invoices.paid_at end;
  if st = 'paid' and old is distinct from 'paid' and coalesce((_i ->> 'amount_paid')::int, 0) > 0 then
    perform private.notify(uid, 'account', 'Payment received: ' || private.money((_i ->> 'amount_paid')::int, upper(coalesce(_i ->> 'currency', 'usd'))),
      'Your receipt is in Payments → Invoices and payment history.', '#parent/payments', null, 'invoice:' || (_i ->> 'id') || ':paid');
  end if;
end $$;

-- Prices created in Stripe by the server for a Super Admin (checked again here).
create or replace function public.billing_srv_set_prices(_secret text, _actor uuid, _plan text, _product text, _month text, _year text)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.billing_plans;
begin
  perform private.billing_srv_check(_secret);
  if not private.user_has_role(_actor, 'super_admin') then raise exception 'Only a super admin can sync prices.' using errcode = '42501'; end if;
  select * into p from public.billing_plans where id = _plan for update;
  if not found or p.monthly_cents = 0 then raise exception 'Only paid plans have Stripe prices.'; end if;
  update public.billing_plans set stripe_product_id = _product, stripe_price_monthly = _month, stripe_price_annual = _year, prices_synced_at = now() where id = _plan;
  insert into private.billing_prices (price_id, plan_id, interval, amount_cents) values (_month, _plan, 'month', p.monthly_cents) on conflict do nothing;
  insert into private.billing_prices (price_id, plan_id, interval, amount_cents) values (_year, _plan, 'year', p.annual_cents) on conflict do nothing;
  insert into public.audit_log (actor_id, action, target_id, details)
  values (_actor, 'billing.prices_sync', null, jsonb_build_object('outcome', 'success', 'plan', _plan, 'monthly_cents', p.monthly_cents, 'annual_cents', p.annual_cents));
end $$;

create or replace function public.billing_srv_promotion(_secret text, _code text, _plan text, _interval text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare r public.billing_promotions;
begin
  perform private.billing_srv_check(_secret);
  select * into r from public.billing_promotions where code = upper(btrim(coalesce(_code, '')));
  if not found or not private.promotion_ok(r, _plan, _interval) then return null; end if;
  return r.stripe_promotion_code_id;
end $$;

create or replace function public.billing_srv_promotions_to_sync(_secret text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.billing_srv_check(_secret);
  return (select coalesce(jsonb_agg(to_jsonb(p) - 'created_by'), '[]'::jsonb) from public.billing_promotions p where p.active and p.stripe_promotion_code_id is null);
end $$;

create or replace function public.billing_srv_set_promotion_ids(_secret text, _actor uuid, _id uuid, _coupon text, _promo text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.billing_srv_check(_secret);
  if not private.user_has_role(_actor, 'super_admin') then raise exception 'Only a super admin can sync promotions.' using errcode = '42501'; end if;
  update public.billing_promotions set stripe_coupon_id = _coupon, stripe_promotion_code_id = _promo, updated_at = now() where id = _id;
  insert into public.audit_log (actor_id, action, target_id, details) values (_actor, 'billing.promotion_sync', null, jsonb_build_object('outcome', 'success', 'promotion', _id));
end $$;

do $$ declare f text;
begin
  foreach f in array array['billing_srv_plans(text)', 'billing_srv_customer(text, uuid, text)', 'billing_srv_event(text, text, text, boolean)', 'billing_srv_sync(text, jsonb)',
    'billing_srv_set_pending(text, uuid, text, text, timestamptz)', 'billing_srv_audit(text, uuid, text, jsonb)', 'billing_srv_invoice(text, jsonb)',
    'billing_srv_set_prices(text, uuid, text, text, text, text)', 'billing_srv_promotion(text, text, text, text)', 'billing_srv_promotions_to_sync(text)',
    'billing_srv_set_promotion_ids(text, uuid, uuid, text, text)'] loop
    execute format('revoke execute on function public.%s from public, authenticated', f);
    execute format('grant execute on function public.%s to anon', f);  -- the server calls with the publishable key; the secret is checked inside
  end loop;
end $$;

-- ================================================================= manual plans (Super Admin) stay possible
-- A Super Admin can still give a plan by hand (bank transfer, cash), now including the family plans.
-- A family paying by card is managed by Stripe, so a manual change can't silently overwrite it.
create or replace function public.admin_set_subscription(_user uuid, _plan text, _status text, _renews_on date, _note text, _seats int default null)
returns void language plpgsql security definer set search_path = '' as $$
declare pl jsonb; bp public.billing_plans; cur public.subscriptions; nm text;
begin
  perform public.assert_staff(true);
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'User not found.'; end if;
  select * into cur from public.subscriptions where user_id = _user;
  if cur.provider = 'stripe' and cur.status in ('active', 'trial', 'past_due', 'incomplete') then
    raise exception 'This family pays by card through Stripe. Change or cancel the plan in Stripe, or ask them to use Payments.';
  end if;
  if _plan is null or _plan = '' then
    delete from public.subscriptions where user_id = _user;
    perform public.audit('subscription.clear', _user, '{}'::jsonb);
    return;
  end if;
  select x into pl from public.platform_settings s, jsonb_array_elements(s.plans) x where s.id and x->>'id' = _plan;
  select * into bp from public.billing_plans where id = _plan and monthly_cents > 0;
  if pl is null and bp.id is null then raise exception 'That plan does not exist. Add it in Platform settings first.'; end if;
  if coalesce(_status, '') not in ('active', 'trial', 'cancelled') then raise exception 'Choose active, trial or cancelled.'; end if;
  if pl is not null and _seats is not null and _seats > coalesce((pl->>'max_children')::int, 20) then raise exception 'This plan covers at most % children.', pl->>'max_children'; end if;
  nm := coalesce(pl->>'name', bp.name);
  insert into public.subscriptions (user_id, plan, status, renews_on, note, seats, provider, current_period_end, updated_by, updated_at)
  values (_user, _plan, _status, _renews_on, left(coalesce(_note, ''), 300), _seats, 'manual', _renews_on::timestamptz, (select auth.uid()), now())
  on conflict (user_id) do update set plan = excluded.plan, status = excluded.status, renews_on = excluded.renews_on,
    note = excluded.note, seats = excluded.seats, provider = 'manual', interval = null, stripe_subscription_id = null,
    current_period_end = excluded.current_period_end,
    cancel_at_period_end = false, pending_plan = null, pending_interval = null, pending_at = null, past_due_since = null, grace_until = null,
    updated_by = excluded.updated_by, updated_at = now();
  perform public.audit('subscription.set', _user, jsonb_build_object('plan', _plan, 'status', _status, 'seats', _seats));
  perform private.notify(_user, 'account', 'Your plan: ' || nm || case when _status = 'active' then '' else ' (' || _status || ')' end,
    'An administrator updated your subscription.', '', null, null);
end $$;
revoke execute on function public.admin_set_subscription(uuid, text, text, date, text, int) from public, anon;
grant execute on function public.admin_set_subscription(uuid, text, text, date, text, int) to authenticated;
