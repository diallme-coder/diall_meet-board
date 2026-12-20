-- 0012 Security core: feature switches, security events and incidents, tamper-evident audit log,
-- sessions and revocation, stricter sign-in rules, administrator scopes, passkey step-up for
-- privileged actions, and the records the sign-in proxy keeps.
--
-- Rollout: every rule that changes what existing users can do is behind a switch in
-- private.security_settings.features. Each switch is 'off', 'pilot' (only users listed in
-- private.security_pilot_users) or 'on'. All switches start 'off'. A Super Admin turns them on
-- from the Security Center after approving the release.

-- ---------------------------------------------------------------- switches
create table if not exists private.security_settings (
  id int primary key default 1 check (id = 1),
  features jsonb not null default jsonb_build_object(
    'session_check', 'off',      -- revoked sessions stop working at once, not when their token expires
    'email_verified', 'off',     -- accounts must verify their email before using the app
    'mfa_tutors', 'off',         -- professionals need two-factor in the session to act as professionals
    'admin_scopes', 'off',       -- administrators only reach the areas a Super Admin assigned
    'priv_stepup', 'off',        -- privileged actions need a recent passkey check
    'file_scan', 'off',          -- other people can open uploaded files only after a clean malware scan
    'recording_consent', 'off'   -- recordings only for meetings set to "recording with consent"
  ),
  lockout_threshold int not null default 5 check (lockout_threshold between 3 and 20),
  lockout_minutes int not null default 15 check (lockout_minutes between 1 and 1440),
  ip_threshold int not null default 30 check (ip_threshold between 5 and 500),
  window_minutes int not null default 15 check (window_minutes between 1 and 120),
  stepup_minutes int not null default 10 check (stepup_minutes between 1 and 60),
  retention_days int not null default 180 check (retention_days between 30 and 730),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into private.security_settings (id) values (1) on conflict do nothing;

create table if not exists private.security_pilot_users (
  user_id uuid primary key references auth.users (id) on delete cascade,
  added_at timestamptz not null default now()
);

-- Tables used by the functions below.
create table if not exists private.admin_scopes (
  user_id uuid not null references public.profiles (id) on delete cascade,
  scope text not null check (scope in ('users', 'families', 'support', 'reports', 'security')),
  granted_by uuid,
  granted_at timestamptz not null default now(),
  primary key (user_id, scope)
);
create table if not exists private.webauthn_credentials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  credential_id text not null unique check (credential_id ~ '^[A-Za-z0-9_-]{16,1400}$'),
  public_key text not null check (char_length(public_key) <= 2000),
  alg int not null check (alg in (-7, -8, -257)),
  sign_count bigint not null default 0,
  name text not null default 'Passkey' check (char_length(name) <= 60),
  rp_id text not null check (char_length(rp_id) <= 253),
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
create index if not exists webauthn_user on private.webauthn_credentials (user_id);
create table if not exists private.privileged_grants (
  user_id uuid not null references auth.users (id) on delete cascade,
  session_id uuid not null,
  granted_at timestamptz not null default now(),
  expires_at timestamptz not null,
  credential_id text,
  primary key (user_id, session_id)
);


create or replace function private.sec_on(_feature text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case coalesce((select s.features ->> _feature from private.security_settings s where s.id = 1), 'off')
    when 'on' then true
    when 'pilot' then exists (select 1 from private.security_pilot_users p where p.user_id = (select auth.uid()))
    else false end;
$$;

-- Server-to-database secrets (only their SHA-256 is stored here).
create table if not exists private.service_secrets (
  name text primary key,
  hash text not null,
  created_at timestamptz not null default now()
);
create or replace function private.check_secret(_name text, _value text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(char_length(_value) >= 32, false)
     and exists (select 1 from private.service_secrets s where s.name = _name
                 and s.hash = encode(extensions.digest(convert_to(_value, 'UTF8'), 'sha256'), 'hex'));
$$;

-- ---------------------------------------------------------------- session, email and MFA rules
create or replace function private.session_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select (not private.sec_on('session_check'))
      or (coalesce((select auth.jwt()) ->> 'session_id', '') ~ '^[0-9a-f-]{36}$'
          and exists (select 1 from auth.sessions s where s.id = ((select auth.jwt()) ->> 'session_id')::uuid
                      and s.user_id = (select auth.uid())));
$$;
create or replace function private.email_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select (not private.sec_on('email_verified'))
      or exists (select 1 from auth.users u where u.id = (select auth.uid()) and u.email_confirmed_at is not null);
$$;

create or replace function public.has_role(_role public.app_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
      select 1 from public.user_roles ur
      join public.profiles p on p.id = ur.user_id
      where ur.user_id = (select auth.uid()) and ur.role = _role and p.status = 'active')
    and private.session_ok() and private.email_ok()
    and (_role <> 'tutor' or not private.sec_on('mfa_tutors') or public.is_mfa());
$$;

create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.status = 'active')
     and private.session_ok() and private.email_ok();
$$;

-- ---------------------------------------------------------------- security events
create table if not exists private.security_events (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  severity text not null default 'info' check (severity in ('info', 'low', 'medium', 'high', 'critical')),
  source text not null default 'database' check (source in ('database', 'server', 'auth', 'storage', 'browser', 'scanner', 'job')),
  actor_id uuid,
  target_id uuid,
  ip_hash text check (ip_hash is null or ip_hash ~ '^[0-9a-f]{64}$'),
  ip_prefix text check (char_length(ip_prefix) <= 50),
  user_agent text check (char_length(user_agent) <= 120),
  route text check (char_length(route) <= 120),
  details jsonb not null default '{}'::jsonb,
  incident_id bigint
);
create index if not exists security_events_time on private.security_events (created_at desc);
create index if not exists security_events_kind on private.security_events (kind, created_at desc);
create index if not exists security_events_ip on private.security_events (ip_hash, created_at desc);
create index if not exists security_events_target on private.security_events (target_id, created_at desc);

-- Keep secrets and personal data out of logs: drop sensitive keys, shorten long values.
create or replace function private.clean_details(_d jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb; out jsonb := '{}'::jsonb; n int := 0;
begin
  if _d is null or jsonb_typeof(_d) <> 'object' then return '{}'::jsonb; end if;
  for k, v in select * from jsonb_each(_d) loop
    n := n + 1; exit when n > 30;
    continue when k ~* '(pass|token|secret|authorization|cookie|apikey|api_key|jwt|otp|code_verifier|refresh|answer|correct_index|grade|score|birth|phone|email$)';
    if jsonb_typeof(v) = 'string' then out := out || jsonb_build_object(left(k, 40), left(v #>> '{}', 300));
    elsif jsonb_typeof(v) in ('number', 'boolean', 'null') then out := out || jsonb_build_object(left(k, 40), v);
    elsif jsonb_typeof(v) = 'array' then out := out || jsonb_build_object(left(k, 40), (select coalesce(jsonb_agg(left(x #>> '{}', 100)), '[]'::jsonb) from (select x from jsonb_array_elements(v) x limit 10) y));
    else out := out || jsonb_build_object(left(k, 40), private.clean_details(v));
    end if;
  end loop;
  return out;
end $$;

-- People who see security alerts: Super Admins, and admins with the security scope (all admins while scopes are off).
create or replace function private.security_staff()
returns table (user_id uuid, link text) language sql stable security definer set search_path = '' as $$
  select ur.user_id, case when bool_or(ur.role = 'super_admin') then '#super_admin/security' else '#admin/security' end
    from public.user_roles ur join public.profiles p on p.id = ur.user_id and p.status = 'active'
   where ur.role in ('admin', 'super_admin')
   group by ur.user_id
  having bool_or(ur.role = 'super_admin')
      or coalesce((select s.features ->> 'admin_scopes' from private.security_settings s where s.id = 1), 'off') <> 'on'
      or exists (select 1 from private.admin_scopes a where a.user_id = ur.user_id and a.scope = 'security');
$$;

create table if not exists private.security_incidents (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  title text not null check (char_length(title) between 1 and 200),
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  status text not null default 'open' check (status in ('open', 'investigating', 'contained', 'resolved', 'false_positive')),
  rule text not null default 'manual',
  rule_key text not null default '',
  assignee uuid,
  event_count int not null default 0,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index if not exists security_incidents_open on private.security_incidents (rule, rule_key) where status in ('open', 'investigating', 'contained');
create table if not exists private.incident_notes (
  id bigint generated always as identity primary key,
  incident_id bigint not null references private.security_incidents (id) on delete cascade,
  author_id uuid,
  created_at timestamptz not null default now(),
  kind text not null default 'note' check (kind in ('note', 'status', 'assign', 'system')),
  body text not null check (char_length(body) between 1 and 4000)
);

create or replace function private.sev_rank(_s text)
returns int language sql immutable set search_path = '' as $$
  select case _s when 'critical' then 5 when 'high' then 4 when 'medium' then 3 when 'low' then 2 else 1 end;
$$;

-- Open (or add to) the incident for a rule and key, and tell the security staff about new ones.
create or replace function private.raise_incident(_rule text, _key text, _title text, _severity text, _event bigint)
returns bigint language plpgsql security definer set search_path = '' as $$
declare iid bigint; created boolean := false; r record;
begin
  select id into iid from private.security_incidents where rule = _rule and rule_key = coalesce(_key, '') and status in ('open', 'investigating', 'contained');
  if iid is null then
    insert into private.security_incidents (title, severity, rule, rule_key, event_count)
    values (left(_title, 200), _severity, _rule, coalesce(_key, ''), 0)
    on conflict do nothing returning id into iid;
    if iid is null then
      select id into iid from private.security_incidents where rule = _rule and rule_key = coalesce(_key, '') and status in ('open', 'investigating', 'contained');
    else
      created := true;
      insert into private.incident_notes (incident_id, kind, body) values (iid, 'system', 'Opened automatically by the rule “' || _rule || '”.');
    end if;
  end if;
  update private.security_incidents
     set event_count = event_count + case when _event is null then 0 else 1 end, last_seen = now(), updated_at = now(),
         severity = case when private.sev_rank(_severity) > private.sev_rank(severity) then _severity else severity end
   where id = iid;
  if _event is not null then update private.security_events set incident_id = iid where id = _event; end if;
  if created then
    for r in select * from private.security_staff() loop
      perform private.notify(r.user_id, 'security', upper(left(_severity, 1)) || substr(_severity, 2) || ' security alert: ' || left(_title, 120),
        'Open the Security Center to investigate.', r.link, null, 'incident:' || iid);
    end loop;
  end if;
  return iid;
end $$;

-- Record a security event. Immediate rules open incidents for the most serious kinds.
create or replace function private.log_event(_kind text, _severity text, _source text, _actor uuid, _target uuid, _details jsonb,
                                             _ip_hash text default null, _ip_prefix text default null, _ua text default null, _route text default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare eid bigint; d jsonb := private.clean_details(_details);
begin
  insert into private.security_events (kind, severity, source, actor_id, target_id, ip_hash, ip_prefix, user_agent, route, details)
  values (_kind, coalesce(_severity, 'info'), coalesce(_source, 'database'), _actor, _target,
          case when _ip_hash ~ '^[0-9a-f]{64}$' then _ip_hash end, left(_ip_prefix, 50), left(_ua, 120), left(_route, 120), d)
  returning id into eid;
  if _kind = 'malware_detected' then
    perform private.raise_incident('malware', coalesce(d ->> 'sha256', eid::text), 'Malware blocked in an upload', 'critical', eid);
  elsif _kind = 'privilege_change' and _severity in ('high', 'critical') then
    perform private.raise_incident('privilege_change', coalesce(_target::text, ''), 'Administrator access changed', 'high', eid);
  elsif _kind = 'account_locked' then
    perform private.raise_incident('account_locked', coalesce(d ->> 'email_hash', _target::text, ''), 'Account locked after repeated failed sign-ins', 'medium', eid);
  elsif _kind = 'suspicious_login' then
    perform private.raise_incident('suspicious_login', coalesce(_target::text, ''), 'Suspicious sign-in', 'medium', eid);
  elsif _kind = 'audit_chain_broken' then
    perform private.raise_incident('audit_chain', '', 'Audit log integrity check failed', 'critical', eid);
  end if;
  return eid;
end $$;

-- The web server reports events it sees (rate limits, denied requests, uploads, CSP reports).
create or replace function public.ingest_security_event(_secret text, _event jsonb)
returns bigint language plpgsql security definer set search_path = '' as $$
declare k text := _event ->> 'kind'; s text := coalesce(_event ->> 'severity', 'info');
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if k is null or k !~ '^[a-z_]{3,40}$' then raise exception 'Bad event.'; end if;
  if s not in ('info', 'low', 'medium', 'high', 'critical') then s := 'info'; end if;
  return private.log_event(k, s, coalesce(nullif(_event ->> 'source', ''), 'server'),
    nullif(_event ->> 'actor_id', '')::uuid, nullif(_event ->> 'target_id', '')::uuid, coalesce(_event -> 'details', '{}'::jsonb),
    _event ->> 'ip_hash', _event ->> 'ip_prefix', _event ->> 'user_agent', _event ->> 'route');
end $$;

-- ---------------------------------------------------------------- tamper-evident audit log
alter table public.audit_log add column if not exists prev_hash text;
alter table public.audit_log add column if not exists row_hash text;

create or replace function private.audit_row_hash(_prev text, _id bigint, _actor uuid, _action text, _target uuid, _details jsonb, _at timestamptz)
returns text language sql immutable set search_path = '' as $$
  select encode(extensions.digest(convert_to(
    coalesce(_prev, 'GENESIS') || '|' || _id::text || '|' || coalesce(_actor::text, '') || '|' || _action || '|' || coalesce(_target::text, '') || '|' ||
    coalesce(_details, '{}'::jsonb)::text || '|' || to_char(_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), 'UTF8'), 'sha256'), 'hex');
$$;

-- Backfill the chain for rows written before this migration.
do $$
declare r record; prev text := null;
begin
  for r in select * from public.audit_log order by id loop
    update public.audit_log set prev_hash = coalesce(prev, 'GENESIS'),
           row_hash = private.audit_row_hash(prev, r.id, r.actor_id, r.action, r.target_id, r.details, r.created_at)
     where id = r.id;
    prev := private.audit_row_hash(prev, r.id, r.actor_id, r.action, r.target_id, r.details, r.created_at);
  end loop;
end $$;

create or replace function private.audit_chain_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare prev text;
begin
  perform pg_advisory_xact_lock(hashtext('ssc_audit_chain'));
  new.created_at := coalesce(new.created_at, now());
  select row_hash into prev from public.audit_log order by id desc limit 1;
  new.prev_hash := coalesce(prev, 'GENESIS');
  new.row_hash := private.audit_row_hash(prev, new.id, new.actor_id, new.action, new.target_id, new.details, new.created_at);
  return new;
end $$;
create or replace function private.audit_no_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'The audit log can''t be changed or deleted.' using errcode = '42501';
end $$;
drop trigger if exists audit_chain on public.audit_log;
create trigger audit_chain before insert on public.audit_log for each row execute function private.audit_chain_insert();
drop trigger if exists audit_immutable on public.audit_log;
create trigger audit_immutable before update or delete on public.audit_log for each row execute function private.audit_no_change();
drop trigger if exists audit_no_truncate on public.audit_log;
create trigger audit_no_truncate before truncate on public.audit_log for each statement execute function private.audit_no_change();
revoke update, delete, truncate on public.audit_log from public, anon, authenticated, service_role;

-- Returns null when the chain is intact, otherwise the first id that doesn't match.
create or replace function private.audit_verify()
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare r record; prev text := null; want text;
begin
  for r in select * from public.audit_log order by id loop
    want := private.audit_row_hash(prev, r.id, r.actor_id, r.action, r.target_id, r.details, r.created_at);
    if r.row_hash is distinct from want or r.prev_hash is distinct from coalesce(prev, 'GENESIS') then return r.id; end if;
    prev := r.row_hash;
  end loop;
  return null;
end $$;

-- Role changes are recorded however they happen (app, SQL editor or a future tool).
create or replace function private.on_role_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare row_ public.user_roles := coalesce(new, old); staff boolean;
begin
  staff := row_.role in ('admin', 'super_admin');
  insert into public.audit_log (actor_id, action, target_id, details)
  values ((select auth.uid()), case when tg_op = 'INSERT' then 'role.granted' else 'role.removed' end, row_.user_id,
          jsonb_build_object('role', row_.role, 'by', coalesce((select auth.uid())::text, current_user)));
  perform private.log_event('privilege_change', case when staff then 'high' else 'low' end, 'database', (select auth.uid()), row_.user_id,
    jsonb_build_object('role', row_.role, 'change', lower(tg_op)));
  return null;
end $$;
drop trigger if exists roles_audit on public.user_roles;
create trigger roles_audit after insert or delete on public.user_roles for each row execute function private.on_role_change();

-- ---------------------------------------------------------------- administrator scopes
create or replace function private.admin_can(_scope text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_role('super_admin')
      or (public.has_role('admin') and (not private.sec_on('admin_scopes')
          or exists (select 1 from private.admin_scopes s where s.user_id = (select auth.uid()) and s.scope = _scope)));
$$;
create or replace function private.require_scope(_scope text)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.admin_can(_scope) then
    raise exception 'Your administrator account doesn''t include “%”. Ask a Super Admin to add it.', _scope using errcode = '42501';
  end if;
end $$;

-- ---------------------------------------------------------------- passkeys and step-up
create or replace function private.stepup_ok()
returns boolean language sql stable security definer set search_path = '' as $$
  select (not private.sec_on('priv_stepup'))
      or exists (select 1 from private.privileged_grants g
                  where g.user_id = (select auth.uid()) and g.session_id::text = coalesce((select auth.jwt()) ->> 'session_id', '')
                    and g.expires_at > now());
$$;
create or replace function private.require_stepup()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.stepup_ok() then
    raise exception 'Confirm with your passkey to do this (privileged action).' using errcode = '42501', hint = 'stepup';
  end if;
end $$;

-- Used only by the web server, which verifies passkey signatures.
create or replace function public.passkey_server(_secret text, _op text, _args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := nullif(_args ->> 'user_id', '')::uuid; c private.webauthn_credentials; mins int;
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if _op = 'list' then
    return coalesce((select jsonb_agg(jsonb_build_object('credential_id', w.credential_id, 'public_key', w.public_key, 'alg', w.alg, 'sign_count', w.sign_count, 'rp_id', w.rp_id))
                       from private.webauthn_credentials w where w.user_id = uid), '[]'::jsonb);
  elsif _op = 'save' then
    if (select count(*) from private.webauthn_credentials where user_id = uid) >= 10 then raise exception 'You can have up to 10 passkeys.'; end if;
    insert into private.webauthn_credentials (user_id, credential_id, public_key, alg, sign_count, name, rp_id)
    values (uid, _args ->> 'credential_id', _args ->> 'public_key', (_args ->> 'alg')::int, coalesce((_args ->> 'sign_count')::bigint, 0),
            left(coalesce(nullif(btrim(_args ->> 'name'), ''), 'Passkey'), 60), _args ->> 'rp_id')
    returning * into c;
    insert into public.audit_log (actor_id, action, target_id, details) values (uid, 'passkey.added', uid, jsonb_build_object('name', c.name, 'rp_id', c.rp_id));
    perform private.log_event('passkey_added', 'low', 'server', uid, uid, jsonb_build_object('rp_id', c.rp_id));
    return jsonb_build_object('id', c.id);
  elsif _op = 'used' then
    update private.webauthn_credentials set sign_count = greatest(sign_count, coalesce((_args ->> 'sign_count')::bigint, 0)), last_used_at = now()
     where credential_id = _args ->> 'credential_id' and user_id = uid;
    return jsonb_build_object('ok', found);
  elsif _op = 'grant' then
    select stepup_minutes into mins from private.security_settings where id = 1;
    insert into private.privileged_grants (user_id, session_id, expires_at, credential_id)
    values (uid, (_args ->> 'session_id')::uuid, now() + make_interval(mins => mins), _args ->> 'credential_id')
    on conflict (user_id, session_id) do update set granted_at = now(), expires_at = excluded.expires_at, credential_id = excluded.credential_id;
    perform private.log_event('stepup_granted', 'info', 'server', uid, uid, jsonb_build_object('minutes', mins));
    return jsonb_build_object('expires_at', now() + make_interval(mins => mins));
  elsif _op = 'failed' then
    perform private.log_event('stepup_failed', 'medium', 'server', uid, uid, jsonb_build_object('reason', left(_args ->> 'reason', 80)));
    return '{}'::jsonb;
  end if;
  raise exception 'Unknown operation.';
end $$;

create or replace function public.my_passkeys()
returns table (id uuid, name text, rp_id text, created_at timestamptz, last_used_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select w.id, w.name, w.rp_id, w.created_at, w.last_used_at from private.webauthn_credentials w
   where w.user_id = (select auth.uid()) order by w.created_at;
$$;
create or replace function public.remove_my_passkey(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if not public.is_mfa() then raise exception 'Verify with two-factor first.' using errcode = '42501'; end if;
  if public.has_role('super_admin') and (select count(*) from private.webauthn_credentials where user_id = uid) <= 1 and private.sec_on('priv_stepup') then
    raise exception 'Add another passkey before removing your last one.';
  end if;
  perform private.require_stepup();
  delete from private.webauthn_credentials where id = _id and user_id = uid;
  if found then
    insert into public.audit_log (actor_id, action, target_id, details) values (uid, 'passkey.removed', uid, '{}'::jsonb);
    perform private.log_event('passkey_removed', 'low', 'database', uid, uid, '{}'::jsonb);
  end if;
end $$;

-- ---------------------------------------------------------------- sessions
create or replace function private.mask_ip(_ip text)
returns text language sql immutable set search_path = '' as $$
  select case when _ip is null or _ip = '' then ''
              when _ip ~ '^\d+\.\d+\.\d+\.\d+$' then regexp_replace(_ip, '\.\d+$', '.x')
              else regexp_replace(_ip, '(:[0-9a-fA-F]*){4}$', ':…') end;
$$;
create or replace function public.my_sessions()
returns table (id uuid, created_at timestamptz, last_active timestamptz, user_agent text, ip text, aal text, current boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.created_at, coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at), left(coalesce(s.user_agent, ''), 200),
         private.mask_ip(host(s.ip)), coalesce(s.aal::text, 'aal1'), s.id::text = coalesce((select auth.jwt()) ->> 'session_id', '')
    from auth.sessions s where s.user_id = (select auth.uid())
   order by coalesce(s.refreshed_at at time zone 'UTC', s.updated_at, s.created_at) desc limit 50;
$$;
create or replace function public.revoke_my_sessions(_id uuid default null, _others boolean default false)
returns int language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); cur text := coalesce((select auth.jwt()) ->> 'session_id', ''); n int;
begin
  if uid is null then raise exception 'Please sign in.' using errcode = '42501'; end if;
  if _others then delete from auth.sessions where user_id = uid and id::text <> cur;
  else delete from auth.sessions where user_id = uid and id = _id; end if;
  get diagnostics n = row_count;
  if n > 0 then
    insert into public.audit_log (actor_id, action, target_id, details) values (uid, 'sessions.revoked', uid, jsonb_build_object('count', n, 'others', _others));
    perform private.log_event('session_revoked', 'info', 'database', uid, uid, jsonb_build_object('count', n));
  end if;
  return n;
end $$;
create or replace function public.admin_revoke_sessions(_user uuid, _reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform public.assert_staff(false);
  perform private.require_scope('users');
  perform private.require_stepup();
  if exists (select 1 from public.user_roles where user_id = _user and role = 'super_admin') and not public.has_role('super_admin') then
    raise exception 'Only a Super Admin can sign out a Super Admin.' using errcode = '42501';
  end if;
  delete from auth.sessions where user_id = _user;
  get diagnostics n = row_count;
  insert into public.audit_log (actor_id, action, target_id, details) values ((select auth.uid()), 'sessions.revoked_by_admin', _user, jsonb_build_object('count', n, 'reason', left(coalesce(_reason, ''), 200)));
  perform private.log_event('session_revoked', 'medium', 'database', (select auth.uid()), _user, jsonb_build_object('count', n, 'by_admin', true));
  return n;
end $$;

-- ---------------------------------------------------------------- sign-in records (written by the sign-in proxy)
create table if not exists private.login_attempts (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  email_hash text not null check (email_hash ~ '^[0-9a-f]{64}$'),
  ip_hash text check (ip_hash ~ '^[0-9a-f]{64}$'),
  ip_prefix text,
  user_agent text,
  success boolean not null,
  user_id uuid,
  reason text
);
create index if not exists login_attempts_email on private.login_attempts (email_hash, created_at desc);
create index if not exists login_attempts_ip on private.login_attempts (ip_hash, created_at desc);
create table if not exists private.login_locks (
  key text primary key,          -- 'acct:<email_hash>' or 'ip:<ip_hash>'
  locked_until timestamptz not null,
  failures int not null default 0,
  created_at timestamptz not null default now()
);
create table if not exists private.known_devices (
  user_id uuid not null references auth.users (id) on delete cascade,
  device_hash text not null check (device_hash ~ '^[0-9a-f]{64}$'),
  user_agent text,
  ip_prefix text,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  primary key (user_id, device_hash)
);

create or replace function public.auth_login_check(_secret text, _email_hash text, _ip_hash text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare l private.login_locks;
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  select * into l from private.login_locks where key in ('acct:' || _email_hash, 'ip:' || coalesce(_ip_hash, '-')) and locked_until > now()
   order by locked_until desc limit 1;
  if found then
    return jsonb_build_object('allowed', false, 'retry_after', ceil(extract(epoch from l.locked_until - now()))::int,
                              'reason', case when l.key like 'ip:%' then 'ip' else 'account' end);
  end if;
  return jsonb_build_object('allowed', true);
end $$;

create or replace function public.auth_login_result(_secret text, _r jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s private.security_settings; eh text := _r ->> 'email_hash'; ih text := nullif(_r ->> 'ip_hash', ''); ok boolean := coalesce((_r ->> 'success')::boolean, false);
  uid uuid := nullif(_r ->> 'user_id', '')::uuid; dh text := nullif(_r ->> 'device_hash', ''); fails int; ipfails int; accts int;
  new_device boolean := false; suspicious text := null; locked boolean := false; had_devices boolean;
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if eh !~ '^[0-9a-f]{64}$' then raise exception 'Bad request.'; end if;
  select * into s from private.security_settings where id = 1;
  insert into private.login_attempts (email_hash, ip_hash, ip_prefix, user_agent, success, user_id, reason)
  values (eh, ih, left(_r ->> 'ip_prefix', 50), left(_r ->> 'user_agent', 120), ok, uid, left(_r ->> 'reason', 60));

  if not ok then
    perform private.log_event('login_failed', 'low', 'auth', null, uid, jsonb_build_object('email_hash', eh, 'reason', left(_r ->> 'reason', 60)), ih, _r ->> 'ip_prefix', _r ->> 'user_agent', '/api/auth/sign-in');
    select count(*) into fails from private.login_attempts where email_hash = eh and not success and created_at > now() - make_interval(mins => s.window_minutes);
    if fails >= s.lockout_threshold then
      insert into private.login_locks (key, locked_until, failures) values ('acct:' || eh, now() + make_interval(mins => s.lockout_minutes), fails)
      on conflict (key) do update set locked_until = excluded.locked_until, failures = excluded.failures;
      locked := true;
      perform private.log_event('account_locked', 'medium', 'auth', null, uid, jsonb_build_object('email_hash', eh, 'failures', fails, 'minutes', s.lockout_minutes), ih, _r ->> 'ip_prefix', _r ->> 'user_agent', '/api/auth/sign-in');
      if uid is not null then
        perform private.notify(uid, 'security', 'Sign-in paused on your account', 'There were ' || fails || ' wrong passwords in a row, so sign-in is paused for ' || s.lockout_minutes || ' minutes. If this wasn''t you, change your password.', '#account/sessions', null, 'lock:' || eh || ':' || to_char(now(), 'YYYYMMDDHH24'));
      end if;
    end if;
    if ih is not null then
      select count(*), count(distinct email_hash) into ipfails, accts from private.login_attempts where ip_hash = ih and not success and created_at > now() - make_interval(mins => s.window_minutes);
      if ipfails >= s.ip_threshold then
        insert into private.login_locks (key, locked_until, failures) values ('ip:' || ih, now() + make_interval(mins => s.lockout_minutes), ipfails)
        on conflict (key) do update set locked_until = excluded.locked_until, failures = excluded.failures;
        perform private.log_event('ip_blocked', 'medium', 'auth', null, null, jsonb_build_object('failures', ipfails, 'accounts', accts), ih, _r ->> 'ip_prefix', _r ->> 'user_agent', '/api/auth/sign-in');
      end if;
    end if;
    return jsonb_build_object('locked', locked);
  end if;

  -- Successful sign-in: device history and suspicious patterns.
  delete from private.login_locks where key = 'acct:' || eh;
  if uid is not null and dh is not null then
    select exists (select 1 from private.known_devices where user_id = uid) into had_devices;
    insert into private.known_devices (user_id, device_hash, user_agent, ip_prefix) values (uid, dh, left(_r ->> 'user_agent', 120), left(_r ->> 'ip_prefix', 50))
    on conflict (user_id, device_hash) do update set last_seen = now(), ip_prefix = excluded.ip_prefix
    returning (xmax = 0) into new_device;
    new_device := new_device and had_devices;
  end if;
  select count(*) into fails from private.login_attempts where email_hash = eh and not success and created_at > now() - interval '30 minutes';
  if fails >= 3 then suspicious := 'Signed in after ' || fails || ' wrong passwords'; end if;
  if ih is not null then
    select count(distinct user_id) into accts from private.login_attempts where ip_hash = ih and success and created_at > now() - interval '60 minutes';
    if accts >= 3 then suspicious := coalesce(suspicious || '; ', '') || accts || ' accounts signed in from the same network within an hour'; end if;
  end if;
  perform private.log_event(case when suspicious is not null then 'suspicious_login' when new_device then 'new_device' else 'login_success' end,
    case when suspicious is not null then 'medium' when new_device then 'low' else 'info' end, 'auth', uid, uid,
    jsonb_build_object('why', suspicious, 'new_device', new_device), ih, _r ->> 'ip_prefix', _r ->> 'user_agent', '/api/auth/sign-in');
  if uid is not null and (new_device or suspicious is not null) then
    perform private.notify(uid, 'security', 'New sign-in to your account', 'A sign-in from ' || coalesce(nullif(left(_r ->> 'user_agent', 60), ''), 'a new device') ||
      '. If this wasn''t you, sign out other sessions and change your password.', '#account/sessions', null, 'newdev:' || uid || ':' || coalesce(dh, '') );
  end if;
  return jsonb_build_object('new_device', new_device, 'suspicious', suspicious is not null);
end $$;

-- ---------------------------------------------------------------- Security Center (read and manage)
create or replace function private.require_security()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  perform private.require_scope('security');
end $$;

create or replace function public.security_summary(_days int default 7)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(_days, 7), 90)));
begin
  perform private.require_security();
  return jsonb_build_object(
    'since', since,
    'counts', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) n from private.security_events where created_at >= since group by kind) x), '{}'::jsonb),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'failed', f, 'blocked', b, 'denied', a) order by d) from (
        select date_trunc('day', created_at)::date d,
               count(*) filter (where kind = 'login_failed') f,
               count(*) filter (where kind in ('rate_limited', 'request_blocked', 'ip_blocked', 'csp_violation')) b,
               count(*) filter (where kind = 'access_denied') a
          from private.security_events where created_at >= since group by 1) x), '[]'::jsonb),
    'open_incidents', coalesce((select jsonb_object_agg(severity, n) from (select severity, count(*) n from private.security_incidents where status in ('open', 'investigating', 'contained') group by severity) x), '{}'::jsonb),
    'active_lockouts', (select count(*) from private.login_locks where locked_until > now()),
    'top_failed_networks', coalesce((select jsonb_agg(jsonb_build_object('ip_prefix', ip_prefix, 'failures', n, 'accounts', a) order by n desc) from (
        select coalesce(ip_prefix, '?') ip_prefix, count(*) n, count(distinct email_hash) a from private.login_attempts
         where not success and created_at >= since group by 1 order by 2 desc limit 5) x), '[]'::jsonb),
    'audit_ok', private.audit_verify() is null,
    'features', (select features from private.security_settings where id = 1)
  );
end $$;

create or replace function public.security_events_list(_kind text default null, _severity text default null, _before bigint default null, _limit int default 50)
returns table (id bigint, created_at timestamptz, kind text, severity text, source text, actor text, target text, ip_prefix text, user_agent text, route text, details jsonb, incident_id bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_security();
  return query
  select e.id, e.created_at, e.kind, e.severity, e.source, coalesce(a.full_name, case when e.actor_id is null then null else 'Deleted user' end),
         coalesce(t.full_name, case when e.target_id is null then null else 'Deleted user' end), e.ip_prefix, e.user_agent, e.route, e.details, e.incident_id
    from private.security_events e
    left join public.profiles a on a.id = e.actor_id
    left join public.profiles t on t.id = e.target_id
   where (_kind is null or _kind = '' or e.kind = _kind)
     and (_severity is null or _severity = '' or private.sev_rank(e.severity) >= private.sev_rank(_severity))
     and (_before is null or e.id < _before)
   order by e.id desc limit greatest(1, least(coalesce(_limit, 50), 200));
end $$;

create or replace function public.security_incidents_list(_status text default 'active')
returns table (id bigint, created_at timestamptz, updated_at timestamptz, title text, severity text, status text, rule text, assignee text, event_count int, last_seen timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_security();
  return query
  select i.id, i.created_at, i.updated_at, i.title, i.severity, i.status, i.rule, p.full_name, i.event_count, i.last_seen
    from private.security_incidents i left join public.profiles p on p.id = i.assignee
   where case coalesce(_status, 'active') when 'active' then i.status in ('open', 'investigating', 'contained') when 'all' then true else i.status = _status end
   order by private.sev_rank(i.severity) desc, i.last_seen desc limit 200;
end $$;

create or replace function public.security_incident(_id bigint)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare i private.security_incidents;
begin
  perform private.require_security();
  select * into i from private.security_incidents where id = _id;
  if not found then raise exception 'Incident not found.'; end if;
  return jsonb_build_object('incident', to_jsonb(i) || jsonb_build_object('assignee_name', (select full_name from public.profiles where id = i.assignee)),
    'notes', coalesce((select jsonb_agg(jsonb_build_object('at', n.created_at, 'kind', n.kind, 'body', n.body, 'author', p.full_name) order by n.id)
                         from private.incident_notes n left join public.profiles p on p.id = n.author_id where n.incident_id = _id), '[]'::jsonb),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.created_at, 'kind', e.kind, 'severity', e.severity, 'ip_prefix', e.ip_prefix, 'details', e.details) order by e.id desc)
                          from (select * from private.security_events where incident_id = _id order by id desc limit 100) e), '[]'::jsonb),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', s.user_id, 'name', p.full_name)) from private.security_staff() s join public.profiles p on p.id = s.user_id), '[]'::jsonb));
end $$;

create or replace function public.security_incident_update(_id bigint, _status text default null, _assignee uuid default null, _note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare i private.security_incidents; uid uuid := (select auth.uid());
begin
  perform private.require_security();
  select * into i from private.security_incidents where id = _id for update;
  if not found then raise exception 'Incident not found.'; end if;
  if _status is not null and _status <> i.status then
    if _status not in ('open', 'investigating', 'contained', 'resolved', 'false_positive') then raise exception 'Unknown status.'; end if;
    if _status in ('resolved', 'false_positive') and coalesce(btrim(_note), '') = '' then raise exception 'Add a note explaining the outcome before closing the incident.'; end if;
    update private.security_incidents set status = _status, updated_at = now(), resolved_at = case when _status in ('resolved', 'false_positive') then now() end where id = _id;
    insert into private.incident_notes (incident_id, author_id, kind, body) values (_id, uid, 'status', 'Status: ' || i.status || ' → ' || _status);
  end if;
  if _assignee is not null and _assignee is distinct from i.assignee then
    if not exists (select 1 from private.security_staff() s where s.user_id = _assignee) then raise exception 'Assign the incident to a security administrator.'; end if;
    update private.security_incidents set assignee = _assignee, updated_at = now() where id = _id;
    insert into private.incident_notes (incident_id, author_id, kind, body) values (_id, uid, 'assign', 'Assigned to ' || coalesce((select full_name from public.profiles where id = _assignee), 'someone'));
  end if;
  if coalesce(btrim(_note), '') <> '' then
    insert into private.incident_notes (incident_id, author_id, kind, body) values (_id, uid, 'note', left(btrim(_note), 4000));
    update private.security_incidents set updated_at = now() where id = _id;
  end if;
  insert into public.audit_log (actor_id, action, target_id, details) values (uid, 'incident.updated', null, jsonb_build_object('incident', _id, 'status', _status));
end $$;

create or replace function public.security_incident_create(_title text, _severity text, _note text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare iid bigint;
begin
  perform private.require_security();
  if coalesce(btrim(_title), '') = '' then raise exception 'Give the incident a title.'; end if;
  if _severity not in ('low', 'medium', 'high', 'critical') then raise exception 'Choose a severity.'; end if;
  insert into private.security_incidents (title, severity, rule, rule_key, assignee) values (left(btrim(_title), 200), _severity, 'manual', gen_random_uuid()::text, (select auth.uid())) returning id into iid;
  insert into private.incident_notes (incident_id, author_id, kind, body) values (iid, (select auth.uid()), 'note', coalesce(nullif(btrim(_note), ''), 'Opened by hand.'));
  insert into public.audit_log (actor_id, action, details) values ((select auth.uid()), 'incident.created', jsonb_build_object('incident', iid, 'severity', _severity));
  return iid;
end $$;

create or replace function public.security_unlock(_email_hash text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_security();
  delete from private.login_locks where key = 'acct:' || _email_hash;
  insert into public.audit_log (actor_id, action, details) values ((select auth.uid()), 'login.unlocked', jsonb_build_object('email_hash', left(_email_hash, 12)));
end $$;

create or replace function public.security_lockouts()
returns table (key text, kind text, locked_until timestamptz, failures int)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_security();
  return query select replace(replace(l.key, 'acct:', ''), 'ip:', ''), case when l.key like 'ip:%' then 'network' else 'account' end, l.locked_until, l.failures
    from private.login_locks l where l.locked_until > now() order by l.locked_until desc;
end $$;

create or replace function public.audit_log_list(_before bigint default null, _limit int default 50)
returns table (id bigint, created_at timestamptz, actor text, action text, target text, details jsonb, row_hash text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_security();
  return query select a.id, a.created_at, p.full_name, a.action, t.full_name, a.details, left(a.row_hash, 16)
    from public.audit_log a left join public.profiles p on p.id = a.actor_id left join public.profiles t on t.id = a.target_id
   where _before is null or a.id < _before order by a.id desc limit greatest(1, least(coalesce(_limit, 50), 200));
end $$;

create or replace function public.verify_audit_chain()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare bad bigint;
begin
  perform private.require_security();
  bad := private.audit_verify();
  return jsonb_build_object('ok', bad is null, 'first_bad_id', bad, 'rows', (select count(*) from public.audit_log), 'head', (select row_hash from public.audit_log order by id desc limit 1));
end $$;

-- SIEM feed: events after an id, as JSON. Pulled by the server's /api/security/feed with its own token.
create or replace function public.security_feed(_secret text, _after bigint, _limit int default 500)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.check_secret('siem', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'time', e.created_at, 'kind', e.kind, 'severity', e.severity, 'source', e.source,
      'actor_id', e.actor_id, 'target_id', e.target_id, 'ip_hash', e.ip_hash, 'ip_prefix', e.ip_prefix, 'user_agent', e.user_agent, 'route', e.route,
      'details', e.details, 'incident_id', e.incident_id) order by e.id)
    from (select * from private.security_events where id > coalesce(_after, 0) order by id limit greatest(1, least(coalesce(_limit, 500), 2000))) e), '[]'::jsonb);
end $$;

-- Settings: read by security staff, changed only by a Super Admin with a fresh passkey check.
create or replace function public.security_settings_get()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_security();
  return (select to_jsonb(s) - 'id' from private.security_settings s where s.id = 1)
    || jsonb_build_object('pilot', coalesce((select jsonb_agg(jsonb_build_object('id', p.user_id, 'name', pr.full_name)) from private.security_pilot_users p left join public.profiles pr on pr.id = p.user_id), '[]'::jsonb),
                          'can_edit', public.has_role('super_admin'));
end $$;

create or replace function public.update_security_settings(_s jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; v text; cur private.security_settings; f jsonb;
begin
  perform public.assert_staff(true);
  perform private.require_stepup();
  select * into cur from private.security_settings where id = 1 for update;
  f := cur.features;
  if jsonb_typeof(_s -> 'features') = 'object' then
    for k, v in select key, value #>> '{}' from jsonb_each(_s -> 'features') loop
      if not (cur.features ? k) then raise exception 'Unknown switch: %', k; end if;
      if v not in ('off', 'pilot', 'on') then raise exception 'Switch values are off, pilot or on.'; end if;
      f := f || jsonb_build_object(k, v);
    end loop;
  end if;
  -- Don't let the only Super Admin lock themselves out of privileged actions.
  if f ->> 'priv_stepup' = 'on' and not exists (select 1 from private.webauthn_credentials w where w.user_id = (select auth.uid())) then
    raise exception 'Add a passkey to your account before turning on passkey checks for everyone.';
  end if;
  update private.security_settings set
    features = f,
    lockout_threshold = coalesce((_s ->> 'lockout_threshold')::int, lockout_threshold),
    lockout_minutes = coalesce((_s ->> 'lockout_minutes')::int, lockout_minutes),
    ip_threshold = coalesce((_s ->> 'ip_threshold')::int, ip_threshold),
    window_minutes = coalesce((_s ->> 'window_minutes')::int, window_minutes),
    stepup_minutes = coalesce((_s ->> 'stepup_minutes')::int, stepup_minutes),
    retention_days = coalesce((_s ->> 'retention_days')::int, retention_days),
    updated_at = now(), updated_by = (select auth.uid())
  where id = 1;
  if jsonb_typeof(_s -> 'pilot') = 'array' then
    delete from private.security_pilot_users;
    insert into private.security_pilot_users (user_id)
    select (x #>> '{}')::uuid from jsonb_array_elements(_s -> 'pilot') x where exists (select 1 from auth.users u where u.id = (x #>> '{}')::uuid)
    on conflict do nothing;
  end if;
  insert into public.audit_log (actor_id, action, details) values ((select auth.uid()), 'security.settings_changed', jsonb_build_object('features', f, 'before', cur.features));
  perform private.log_event('settings_changed', 'high', 'database', (select auth.uid()), null, jsonb_build_object('features', f));
end $$;

-- Administrator scopes, managed by a Super Admin.
create or replace function public.admin_scope_list()
returns table (user_id uuid, name text, scopes text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  return query select ur.user_id, p.full_name, coalesce(array_agg(s.scope order by s.scope) filter (where s.scope is not null), '{}')
    from public.user_roles ur join public.profiles p on p.id = ur.user_id
    left join private.admin_scopes s on s.user_id = ur.user_id
   where ur.role = 'admin' and not exists (select 1 from public.user_roles x where x.user_id = ur.user_id and x.role = 'super_admin')
   group by ur.user_id, p.full_name order by p.full_name;
end $$;
create or replace function public.set_admin_scopes(_user uuid, _scopes text[])
returns void language plpgsql security definer set search_path = '' as $$
declare before text[];
begin
  perform public.assert_staff(true);
  perform private.require_stepup();
  if not exists (select 1 from public.user_roles where user_id = _user and role = 'admin') then raise exception 'That person isn''t an administrator.'; end if;
  select coalesce(array_agg(scope order by scope), '{}') into before from private.admin_scopes where user_id = _user;
  delete from private.admin_scopes where user_id = _user;
  insert into private.admin_scopes (user_id, scope, granted_by)
  select _user, s, (select auth.uid()) from unnest(coalesce(_scopes, '{}')) s where s in ('users', 'families', 'support', 'reports', 'security') on conflict do nothing;
  insert into public.audit_log (actor_id, action, target_id, details) values ((select auth.uid()), 'admin.scopes_changed', _user, jsonb_build_object('before', before, 'after', _scopes));
  perform private.log_event('privilege_change', 'high', 'database', (select auth.uid()), _user, jsonb_build_object('scopes', _scopes));
end $$;

-- ---------------------------------------------------------------- scope and step-up checks on existing admin tools
-- Each listed function keeps its own checks (administrator, two-factor). A thin wrapper with the same
-- name and arguments adds the scope check (and passkey step-up for privileged ones) before calling it.
do $$
declare
  spec record; fn regprocedure; args text; res text; names text; call text; body text; core text; is_set boolean;
begin
  for spec in select * from (values
      ('admin_list_users', 'users', false), ('review_tutor_application', 'users', false), ('set_user_status', 'users', false),
      ('admin_set_birth_date', 'families', false), ('admin_unlink_family', 'families', false),
      ('support_inbox', 'support', false), ('assign_ticket', 'support', false), ('set_ticket_status', 'support', false),
      ('admin_reports', 'reports', false),
      ('update_platform_settings', '', true)
    ) as t(name, scope, stepup) loop
    fn := null;
    select p.oid::regprocedure into fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = spec.name;
    if fn is null then raise notice 'skip %', spec.name; continue; end if;
    if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = spec.name || '__core') then continue; end if;
    select pg_get_function_arguments(p.oid), pg_get_function_result(p.oid), p.proretset,
           coalesce((select string_agg(quote_ident(a), ', ' order by o) from unnest(p.proargnames, p.proargmodes) with ordinality u(a, m, o) where coalesce(m, 'i') in ('i', 'b', 'v')), '')
      into args, res, is_set, names
      from pg_proc p where p.oid = fn;
    -- proargmodes is null when every argument is an input
    if names = '' then
      select coalesce(string_agg(quote_ident(a), ', ' order by o), '') into names from pg_proc p, unnest(p.proargnames) with ordinality u(a, o) where p.oid = fn;
    end if;
    execute format('alter function %s set schema private', fn);
    core := 'private.' || quote_ident(spec.name || '__core');
    execute format('alter function private.%I(%s) rename to %I', spec.name, pg_get_function_identity_arguments(fn), spec.name || '__core');
    call := core || '(' || names || ')';
    body := 'begin ' ||
      case when spec.scope <> '' then 'perform private.require_scope(' || quote_literal(spec.scope) || '); ' else '' end ||
      case when spec.stepup then 'perform private.require_stepup(); ' else '' end ||
      case when is_set then 'return query select * from ' || call || '; '
           when res = 'void' then 'perform ' || call || '; '
           else 'return ' || call || '; ' end || 'end';
    execute format('create function public.%I(%s) returns %s language plpgsql security definer set search_path = '''' as %L', spec.name, args, res, body);
    execute format('revoke execute on function %s.%I(%s) from public, anon, authenticated', 'private', spec.name || '__core', pg_get_function_identity_arguments(fn));
    execute format('revoke execute on function public.%I(%s) from public, anon', spec.name, pg_get_function_identity_arguments(fn));
    execute format('grant execute on function public.%I(%s) to authenticated', spec.name, pg_get_function_identity_arguments(fn));
  end loop;
end $$;

-- set_user_role: staff roles need a Super Admin with a passkey check; other roles need the users scope.
do $$
declare fn regprocedure;
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'set_user_role__core') then return; end if;
  select p.oid::regprocedure into fn from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'set_user_role';
  execute format('alter function %s set schema private', fn);
  alter function private.set_user_role(uuid, public.app_role, boolean) rename to set_user_role__core;
  revoke execute on function private.set_user_role__core(uuid, public.app_role, boolean) from public, anon, authenticated;
end $$;
create or replace function public.set_user_role(_target uuid, _role public.app_role, _enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if _role in ('admin', 'super_admin') or exists (select 1 from public.user_roles where user_id = _target and role in ('admin', 'super_admin')) then
    perform private.require_stepup();
  else
    perform private.require_scope('users');
  end if;
  if _target = (select auth.uid()) and _role in ('admin', 'super_admin') and _enabled then
    raise exception 'You can''t give yourself administrator access.' using errcode = '42501';
  end if;
  perform private.set_user_role__core(_target, _role, _enabled);
end $$;
revoke execute on function public.set_user_role(uuid, public.app_role, boolean) from public, anon;
grant execute on function public.set_user_role(uuid, public.app_role, boolean) to authenticated;

-- What the app needs to know to guide the user (MFA set-up, email check, step-up).
create or replace function public.my_security_state()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'aal', coalesce((select auth.jwt()) ->> 'aal', 'aal1'),
    'email_verified', exists (select 1 from auth.users u where u.id = (select auth.uid()) and u.email_confirmed_at is not null),
    'mfa_factors', (select count(*) from auth.mfa_factors f where f.user_id = (select auth.uid()) and f.status = 'verified'),
    'tutor_needs_mfa', private.sec_on('mfa_tutors') and exists (select 1 from public.user_roles r where r.user_id = (select auth.uid()) and r.role = 'tutor'),
    'email_required', private.sec_on('email_verified'),
    'stepup_required', private.sec_on('priv_stepup'),
    'stepup_until', (select max(g.expires_at) from private.privileged_grants g where g.user_id = (select auth.uid())
                       and g.session_id::text = coalesce((select auth.jwt()) ->> 'session_id', '') and g.expires_at > now()),
    'passkeys', (select count(*) from private.webauthn_credentials c where c.user_id = (select auth.uid())),
    'admin_scopes', coalesce((select jsonb_agg(s.scope order by s.scope) from private.admin_scopes s where s.user_id = (select auth.uid())), '[]'::jsonb),
    'scopes_enforced', private.sec_on('admin_scopes'),
    'session_id', (select auth.jwt()) ->> 'session_id'
  );
$$;


-- ---------------------------------------------------------------- alert rules and housekeeping (every 2 minutes)
create or replace function private.security_jobs()
returns void language plpgsql security definer set search_path = '' as $$
declare s private.security_settings; r record; eid bigint; bad bigint;
begin
  select * into s from private.security_settings where id = 1;
  -- Brute force against one account.
  for r in select details ->> 'email_hash' eh, count(*) n, max(id) last_id from private.security_events
            where kind = 'login_failed' and created_at > now() - interval '15 minutes' group by 1 having count(*) >= s.lockout_threshold loop
    perform private.raise_incident('brute_force', r.eh, 'Repeated wrong passwords on one account', 'high', null);
  end loop;
  -- Credential stuffing: one network failing on many accounts.
  for r in select ip_hash, count(*) n, count(distinct details ->> 'email_hash') a from private.security_events
            where kind = 'login_failed' and ip_hash is not null and created_at > now() - interval '15 minutes'
            group by ip_hash having count(*) >= 10 and count(distinct details ->> 'email_hash') >= 3 loop
    perform private.raise_incident('credential_stuffing', r.ip_hash, 'Many accounts tried from one network (' || r.a || ' accounts)', 'high', null);
  end loop;
  -- Repeated access denials by one user or network.
  for r in select coalesce(actor_id::text, ip_hash, '?') k, count(*) n from private.security_events
            where kind = 'access_denied' and created_at > now() - interval '10 minutes' group by 1 having count(*) >= 10 loop
    perform private.raise_incident('access_denied_spike', r.k, 'Repeated attempts to open things without permission', 'medium', null);
  end loop;
  -- Abusive clients hitting rate limits.
  for r in select ip_hash, count(*) n from private.security_events
            where kind in ('rate_limited', 'request_blocked') and ip_hash is not null and created_at > now() - interval '10 minutes' group by 1 having count(*) >= 50 loop
    perform private.raise_incident('abusive_client', r.ip_hash, 'A network is sending too many requests', 'medium', null);
  end loop;
  -- Files that skipped the scanner (uploaded straight to storage).
  if to_regclass('private.file_scans') is not null then
  for r in select o.id, o.bucket_id, o.owner from storage.objects o
            where o.bucket_id in ('homework', 'recordings', 'materials') and o.created_at < now() - interval '10 minutes' and o.created_at > now() - interval '2 days'
              and not exists (select 1 from private.file_scans f where f.object_id = o.id)
              and not exists (select 1 from private.security_events e where e.kind = 'unscanned_file' and e.details ->> 'object' = o.id::text) loop
    eid := private.log_event('unscanned_file', 'low', 'job', null, r.owner, jsonb_build_object('object', r.id::text, 'bucket', r.bucket_id));
    perform private.raise_incident('scanner_bypass', r.bucket_id, 'Files were uploaded without a malware scan', 'medium', eid);
  end loop;
  end if;
  -- Audit log integrity.
  bad := private.audit_verify();
  if bad is not null and not exists (select 1 from private.security_incidents where rule = 'audit_chain' and status in ('open', 'investigating', 'contained')) then
    perform private.log_event('audit_chain_broken', 'critical', 'job', null, null, jsonb_build_object('first_bad_id', bad));
  end if;
  -- Housekeeping.
  delete from private.privileged_grants where expires_at < now() - interval '1 day';
  delete from private.login_locks where locked_until < now() - interval '1 day';
  delete from private.login_attempts where created_at < now() - interval '30 days';
  delete from private.security_events where created_at < now() - make_interval(days => s.retention_days) and incident_id is null;
end $$;

-- ---------------------------------------------------------------- permissions
revoke all on all tables in schema private from public, anon, authenticated;
do $$
declare f text;
begin
  -- New private helpers: only used inside SECURITY DEFINER functions, never called directly by users.
  foreach f in array array['sec_on(text)', 'check_secret(text, text)', 'session_ok()', 'email_ok()', 'clean_details(jsonb)', 'security_staff()',
    'sev_rank(text)', 'raise_incident(text, text, text, text, bigint)', 'log_event(text, text, text, uuid, uuid, jsonb, text, text, text, text)',
    'audit_row_hash(text, bigint, uuid, text, uuid, jsonb, timestamp with time zone)', 'audit_chain_insert()', 'audit_no_change()', 'audit_verify()',
    'on_role_change()', 'admin_can(text)', 'require_scope(text)', 'stepup_ok()', 'require_stepup()', 'mask_ip(text)', 'require_security()', 'security_jobs()'] loop
    execute 'revoke execute on function private.' || f || ' from public, anon, authenticated';
  end loop;
end $$;
do $$
declare f text;
begin
  foreach f in array array['my_security_state()', 'my_passkeys()', 'remove_my_passkey(uuid)', 'my_sessions()', 'revoke_my_sessions(uuid, boolean)',
    'admin_revoke_sessions(uuid, text)', 'security_summary(integer)', 'security_events_list(text, text, bigint, integer)', 'security_incidents_list(text)',
    'security_incident(bigint)', 'security_incident_update(bigint, text, uuid, text)', 'security_incident_create(text, text, text)', 'security_unlock(text)',
    'security_lockouts()', 'audit_log_list(bigint, integer)', 'verify_audit_chain()', 'security_settings_get()', 'update_security_settings(jsonb)',
    'admin_scope_list()', 'set_admin_scopes(uuid, text[])'] loop
    execute 'revoke execute on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
  -- Server-only functions are protected by their secret; they are callable with the public key only.
  foreach f in array array['ingest_security_event(text, jsonb)', 'passkey_server(text, text, jsonb)', 'auth_login_check(text, text, text)',
    'auth_login_result(text, jsonb)', 'security_feed(text, bigint, integer)'] loop
    execute 'revoke execute on function public.' || f || ' from public, authenticated';
    execute 'grant execute on function public.' || f || ' to anon';
  end loop;
end $$;

select cron.schedule('ssc-security-jobs', '*/2 * * * *', 'select private.security_jobs()');
