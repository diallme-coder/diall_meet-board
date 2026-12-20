-- Stage 5: platform settings, plans and subscriptions, support tickets,
-- manual invoices, AI tutor usage limits, Study Circle messages, admin reports.
--
-- Rules kept from earlier stages:
--   * No table is written directly by users; every change goes through a checked function.
--   * Staff tools need two-factor authentication (assert_staff).
--   * Staff never see private lesson content. They see support tickets because
--     the user wrote them to staff.
--   * No card or bank numbers are stored. Invoices record what is owed and its status.

-- ---------------------------------------------------------------- settings
create table public.platform_settings (
  id boolean primary key default true check (id),
  announcement text not null default '' check (char_length(announcement) <= 300),
  tutor_applications_open boolean not null default true,
  ai_tutor_enabled boolean not null default true,
  ai_daily_limit int not null default 20 check (ai_daily_limit between 0 and 500),
  payments_enabled boolean not null default true,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  support_email text not null default '' check (char_length(support_email) <= 120),
  plans jsonb not null default '[
    {"id":"free","name":"Free","price_cents":0,"interval":"month","features":["Quick meeting rooms","Math step solver","Notifications"]},
    {"id":"family","name":"Family","price_cents":1500,"interval":"month","features":["Up to 4 children","Study Circles","Watch Live","Progress reports"]},
    {"id":"professional","name":"Professional","price_cents":2500,"interval":"month","features":["Unlimited lessons","Assignments and reports","Invoices"]}
  ]'::jsonb check (jsonb_typeof(plans) = 'array' and jsonb_array_length(plans) <= 6),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.platform_settings default values;
alter table public.platform_settings enable row level security;
-- Nothing here is secret: the sign-in page and dashboards read it.
create policy "settings: everyone reads" on public.platform_settings for select to anon, authenticated using (true);
revoke insert, update, delete on public.platform_settings from anon, authenticated;

create or replace function public.update_platform_settings(_s jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p jsonb; f jsonb; changed text[] := '{}'; k text;
begin
  perform public.assert_staff(true);
  if _s is null or jsonb_typeof(_s) <> 'object' then raise exception 'Nothing to save.'; end if;
  for k in select jsonb_object_keys(_s) loop
    if k not in ('announcement', 'tutor_applications_open', 'ai_tutor_enabled', 'ai_daily_limit', 'payments_enabled', 'currency', 'support_email', 'plans') then
      raise exception 'Unknown setting: %', k;
    end if;
    changed := changed || k;
  end loop;
  if _s ? 'plans' then
    if jsonb_typeof(_s->'plans') <> 'array' or jsonb_array_length(_s->'plans') not between 1 and 6 then raise exception 'Add between 1 and 6 plans.'; end if;
    for p in select * from jsonb_array_elements(_s->'plans') loop
      if coalesce(p->>'id', '') !~ '^[a-z0-9_-]{1,20}$' then raise exception 'Each plan needs a short id (lowercase letters, numbers, - or _).'; end if;
      if char_length(coalesce(p->>'name', '')) not between 1 and 40 then raise exception 'Each plan needs a name up to 40 characters.'; end if;
      if jsonb_typeof(p->'price_cents') <> 'number' or (p->>'price_cents')::numeric not between 0 and 1000000 or (p->>'price_cents')::numeric <> trunc((p->>'price_cents')::numeric) then
        raise exception 'Plan prices must be whole cents from 0 to 1,000,000.';
      end if;
      if coalesce(p->>'interval', '') not in ('month', 'year') then raise exception 'Plan interval must be month or year.'; end if;
      if jsonb_typeof(p->'features') <> 'array' or jsonb_array_length(p->'features') > 8 then raise exception 'Each plan can list up to 8 features.'; end if;
      for f in select * from jsonb_array_elements(p->'features') loop
        if jsonb_typeof(f) <> 'string' or char_length(f #>> '{}') not between 1 and 80 then raise exception 'Plan features must be short text.'; end if;
      end loop;
    end loop;
    if (select count(distinct x->>'id') from jsonb_array_elements(_s->'plans') x) <> jsonb_array_length(_s->'plans') then
      raise exception 'Plan ids must be different.';
    end if;
  end if;
  if _s ? 'support_email' and coalesce(_s->>'support_email', '') <> '' and _s->>'support_email' !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Enter a valid support email or leave it empty.';
  end if;

  update public.platform_settings set
    announcement = case when _s ? 'announcement' then btrim(coalesce(_s->>'announcement', '')) else announcement end,
    tutor_applications_open = case when _s ? 'tutor_applications_open' then (_s->>'tutor_applications_open')::boolean else tutor_applications_open end,
    ai_tutor_enabled = case when _s ? 'ai_tutor_enabled' then (_s->>'ai_tutor_enabled')::boolean else ai_tutor_enabled end,
    ai_daily_limit = case when _s ? 'ai_daily_limit' then (_s->>'ai_daily_limit')::int else ai_daily_limit end,
    payments_enabled = case when _s ? 'payments_enabled' then (_s->>'payments_enabled')::boolean else payments_enabled end,
    currency = case when _s ? 'currency' then upper(_s->>'currency') else currency end,
    support_email = case when _s ? 'support_email' then btrim(coalesce(_s->>'support_email', '')) else support_email end,
    plans = case when _s ? 'plans' then _s->'plans' else plans end,
    updated_by = (select auth.uid()), updated_at = now()
  where id;
  perform public.audit('settings.update', null, jsonb_build_object('keys', to_jsonb(changed)));
end $$;
revoke execute on function public.update_platform_settings(jsonb) from public, anon;
grant execute on function public.update_platform_settings(jsonb) to authenticated;

-- Professional applications can be paused.
create or replace function private.applications_open_check()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not (select tutor_applications_open from public.platform_settings where id) then
    raise exception 'New professional applications are paused right now. Please try again later.';
  end if;
  return new;
end $$;
create trigger tutor_applications_open before insert on public.tutor_applications
  for each row execute function private.applications_open_check();

-- ---------------------------------------------------------------- subscriptions
create table public.subscriptions (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  plan text not null check (plan ~ '^[a-z0-9_-]{1,20}$'),
  status text not null default 'active' check (status in ('active', 'trial', 'cancelled')),
  renews_on date,
  note text not null default '' check (char_length(note) <= 300),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.subscriptions enable row level security;
create policy "subscriptions: own or staff read" on public.subscriptions for select to authenticated
  using (user_id = (select auth.uid()) or public.is_staff());
revoke insert, update, delete on public.subscriptions from anon, authenticated;

create or replace function public.admin_set_subscription(_user uuid, _plan text, _status text, _renews_on date, _note text)
returns void language plpgsql security definer set search_path = '' as $$
declare pname text;
begin
  perform public.assert_staff(true);
  if not exists (select 1 from public.profiles where id = _user) then raise exception 'User not found.'; end if;
  if _plan is null or _plan = '' then
    delete from public.subscriptions where user_id = _user;
    perform public.audit('subscription.clear', _user, '{}'::jsonb);
    return;
  end if;
  select x->>'name' into pname from public.platform_settings s, jsonb_array_elements(s.plans) x where s.id and x->>'id' = _plan;
  if pname is null then raise exception 'That plan does not exist. Add it in Platform settings first.'; end if;
  if coalesce(_status, '') not in ('active', 'trial', 'cancelled') then raise exception 'Choose active, trial or cancelled.'; end if;
  insert into public.subscriptions (user_id, plan, status, renews_on, note, updated_by, updated_at)
  values (_user, _plan, _status, _renews_on, left(coalesce(_note, ''), 300), (select auth.uid()), now())
  on conflict (user_id) do update set plan = excluded.plan, status = excluded.status, renews_on = excluded.renews_on,
    note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
  perform public.audit('subscription.set', _user, jsonb_build_object('plan', _plan, 'status', _status));
  perform private.notify(_user, 'account', 'Your plan: ' || pname || case when _status = 'active' then '' else ' (' || _status || ')' end,
    'An administrator updated your subscription.', '', null, null);
end $$;
revoke execute on function public.admin_set_subscription(uuid, text, text, date, text) from public, anon;
grant execute on function public.admin_set_subscription(uuid, text, text, date, text) to authenticated;

create or replace function public.admin_subscriptions()
returns table (user_id uuid, full_name text, email text, plan text, status text, renews_on date, note text, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  return query select s.user_id, p.full_name, p.email, s.plan, s.status, s.renews_on, s.note, s.updated_at
    from public.subscriptions s join public.profiles p on p.id = s.user_id order by s.updated_at desc limit 500;
end $$;
revoke execute on function public.admin_subscriptions() from public, anon;
grant execute on function public.admin_subscriptions() to authenticated;

-- ---------------------------------------------------------------- support
create table public.support_tickets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  subject text not null check (char_length(subject) between 3 and 120),
  category text not null check (category in ('account', 'billing', 'technical', 'safety', 'other')),
  status text not null default 'open' check (status in ('open', 'waiting', 'resolved')),
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  assigned_to uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.support_tickets (user_id);
create index on public.support_tickets (status, updated_at desc);
create table public.support_messages (
  id bigint generated always as identity primary key,
  ticket_id uuid not null references public.support_tickets (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  from_staff boolean not null default false,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index on public.support_messages (ticket_id, created_at);
alter table public.support_tickets enable row level security;
alter table public.support_messages enable row level security;
create policy "tickets: owner or staff read" on public.support_tickets for select to authenticated
  using (user_id = (select auth.uid()) or public.is_staff());
create policy "ticket messages: owner or staff read" on public.support_messages for select to authenticated
  using (exists (select 1 from public.support_tickets t where t.id = ticket_id and (t.user_id = (select auth.uid()) or public.is_staff())));
revoke insert, update, delete on public.support_tickets, public.support_messages from anon, authenticated;

create or replace function private.notify_staff(_title text, _body text, _dedupe text)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select ur.user_id, bool_or(ur.role = 'super_admin') as sup from public.user_roles ur
           where ur.role in ('admin', 'super_admin') group by ur.user_id loop
    perform private.notify(r.user_id, 'support', _title, _body,
      case when r.sup then '#super_admin/support' else '#admin/support' end, null, _dedupe);
  end loop;
end $$;
revoke execute on function private.notify_staff(text, text, text) from public, anon, authenticated;

create or replace function public.open_ticket(_subject text, _category text, _body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); tid uuid;
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if (select count(*) from public.support_tickets where user_id = uid and status <> 'resolved') >= 5 then
    raise exception 'You have 5 open requests. Please wait for an answer or close one first.';
  end if;
  if (select count(*) from public.support_tickets where user_id = uid and created_at > now() - interval '1 day') >= 10 then
    raise exception 'Too many requests today. Please try again tomorrow.';
  end if;
  if char_length(btrim(coalesce(_body, ''))) < 5 then raise exception 'Please describe the problem.'; end if;
  insert into public.support_tickets (user_id, subject, category, priority)
  values (uid, btrim(_subject), _category, case when _category = 'safety' then 'high' else 'normal' end)
  returning id into tid;
  insert into public.support_messages (ticket_id, author_id, from_staff, body) values (tid, uid, false, btrim(_body));
  perform private.notify_staff(case when _category = 'safety' then 'Safety report: ' else 'New support request: ' end || left(btrim(_subject), 80),
    'Open Support to answer it.', 'ticket-new-' || tid);
  return tid;
end $$;

create or replace function public.reply_ticket(_ticket uuid, _body text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); t public.support_tickets; staff boolean;
begin
  select * into t from public.support_tickets where id = _ticket;
  if not found then raise exception 'Request not found.'; end if;
  staff := t.user_id <> uid;
  if staff then perform public.assert_staff(false);
  elsif not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(_body, ''))) = 0 then raise exception 'Write a message first.'; end if;
  if (select count(*) from public.support_messages where author_id = uid and created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'Too many messages. Please wait a few minutes.';
  end if;
  insert into public.support_messages (ticket_id, author_id, from_staff, body) values (_ticket, uid, staff, btrim(_body));
  update public.support_tickets set status = case when staff then 'waiting' else 'open' end,
    assigned_to = case when staff and assigned_to is null then uid else assigned_to end, updated_at = now()
  where id = _ticket;
  if staff then
    perform public.audit('support.reply', t.user_id, jsonb_build_object('ticket', _ticket));
    perform private.notify(t.user_id, 'support', 'Support replied: ' || left(t.subject, 80), 'Open Help & support to read the answer.',
      '#' || coalesce((select r.role::text from public.user_roles r where r.user_id = t.user_id
                       order by array_position(array['super_admin','admin','tutor','parent','student']::text[], r.role::text) limit 1), 'none') || '/support',
      null, 'ticket-reply-' || _ticket || '-' || (select count(*) from public.support_messages where ticket_id = _ticket));
  elsif t.assigned_to is not null then
    perform private.notify(t.assigned_to, 'support', 'New reply: ' || left(t.subject, 80), 'The user answered their support request.',
      case when private.user_has_role(t.assigned_to, 'super_admin') then '#super_admin/support' else '#admin/support' end,
      null, 'ticket-user-' || _ticket || '-' || (select count(*) from public.support_messages where ticket_id = _ticket));
  end if;
end $$;

create or replace function public.set_ticket_status(_ticket uuid, _status text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); t public.support_tickets;
begin
  select * into t from public.support_tickets where id = _ticket;
  if not found then raise exception 'Request not found.'; end if;
  if _status not in ('open', 'waiting', 'resolved') then raise exception 'Unknown status.'; end if;
  if t.user_id = uid then
    if _status = 'waiting' then raise exception 'Only support can mark a request as waiting.'; end if;
  else
    perform public.assert_staff(false);
    perform public.audit('support.status', t.user_id, jsonb_build_object('ticket', _ticket, 'status', _status));
  end if;
  update public.support_tickets set status = _status, updated_at = now() where id = _ticket;
end $$;

create or replace function public.assign_ticket(_ticket uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  update public.support_tickets set assigned_to = (select auth.uid()), updated_at = now() where id = _ticket;
  if not found then raise exception 'Request not found.'; end if;
end $$;

create or replace function public.support_inbox(_status text default null)
returns table (id uuid, subject text, category text, status text, priority text, created_at timestamptz, updated_at timestamptz,
               user_id uuid, user_name text, user_email text, assigned_to uuid, assigned_name text, messages bigint, last_from_staff boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(false);
  return query
    select t.id, t.subject, t.category, t.status, t.priority, t.created_at, t.updated_at, t.user_id, p.full_name, p.email,
           t.assigned_to, a.full_name, (select count(*) from public.support_messages m where m.ticket_id = t.id),
           coalesce((select m.from_staff from public.support_messages m where m.ticket_id = t.id order by m.created_at desc limit 1), false)
    from public.support_tickets t join public.profiles p on p.id = t.user_id left join public.profiles a on a.id = t.assigned_to
    where _status is null or t.status = _status
    order by (t.status = 'resolved'), (t.priority = 'high') desc, t.updated_at desc limit 300;
end $$;

create or replace function public.ticket_thread(_ticket uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare t public.support_tickets; uid uuid := (select auth.uid());
begin
  select * into t from public.support_tickets where id = _ticket;
  if not found or (t.user_id <> uid and not public.is_staff()) then raise exception 'Request not found.'; end if;
  return jsonb_build_object('ticket', to_jsonb(t) || jsonb_build_object('user_name', (select full_name from public.profiles where id = t.user_id)),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'body', m.body, 'from_staff', m.from_staff, 'mine', m.author_id = uid,
        'author', case when m.from_staff then 'Support' || coalesce(' · ' || nullif(split_part(p.full_name, ' ', 1), ''), '') else coalesce(nullif(p.full_name, ''), 'User') end,
        'created_at', m.created_at) order by m.created_at)
      from public.support_messages m left join public.profiles p on p.id = m.author_id where m.ticket_id = _ticket), '[]'::jsonb));
end $$;

revoke execute on function public.open_ticket(text, text, text), public.reply_ticket(uuid, text), public.set_ticket_status(uuid, text),
  public.assign_ticket(uuid), public.support_inbox(text), public.ticket_thread(uuid) from public, anon;
grant execute on function public.open_ticket(text, text, text), public.reply_ticket(uuid, text), public.set_ticket_status(uuid, text),
  public.assign_ticket(uuid), public.support_inbox(text), public.ticket_thread(uuid) to authenticated;

-- ---------------------------------------------------------------- invoices (manual payments)
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  lesson_id uuid references public.lessons (id) on delete set null,
  description text not null check (char_length(description) between 1 and 200),
  amount_cents int not null check (amount_cents between 1 and 10000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'due' check (status in ('due', 'reported', 'paid', 'void')),
  due_on date,
  reported_by uuid references public.profiles (id) on delete set null,
  reported_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.invoices (tutor_id, created_at desc);
create index on public.invoices (student_id, created_at desc);
create unique index invoices_one_per_lesson on public.invoices (lesson_id) where lesson_id is not null and status <> 'void';
alter table public.invoices enable row level security;
create policy "invoices: tutor, student, parents read" on public.invoices for select to authenticated
  using (tutor_id = (select auth.uid()) or student_id = (select auth.uid()) or private.is_parent_of(student_id));
revoke insert, update, delete on public.invoices from anon, authenticated;

-- Who pays: parents of a student under 18, otherwise the student.
create or replace function private.notify_payer(_student uuid, _title text, _body text, _dedupe text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.is_minor(_student) and exists (select 1 from public.parent_links where student_id = _student) then
    perform private.notify_parents(_student, 'payment', _title, _body, '#parent/payments', _dedupe);
  else
    perform private.notify(_student, 'payment', _title, _body, '#student/payments', null, _dedupe);
  end if;
end $$;
revoke execute on function private.notify_payer(uuid, text, text, text) from public, anon, authenticated;

create or replace function private.money(_cents int, _cur text)
returns text language sql immutable set search_path = '' as $$
  select _cur || ' ' || to_char(_cents / 100.0, 'FM999,999,990.00');
$$;

create or replace function public.create_invoice(_student uuid, _lesson uuid, _description text, _amount_cents int, _due_on date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.platform_settings; iid uuid;
begin
  if not public.has_role('tutor') then raise exception 'Only professionals can create invoices.' using errcode = '42501'; end if;
  select * into s from public.platform_settings where id;
  if not s.payments_enabled then raise exception 'Invoices are turned off on this platform right now.'; end if;
  if not (private.works_with(uid, _student) or exists (
      select 1 from public.circle_members m join public.study_circles c on c.id = m.circle_id
      where m.student_id = _student and m.status = 'active' and c.tutor_id = uid)) then
    raise exception 'You can only invoice your own students.' using errcode = '42501';
  end if;
  if _lesson is not null and not exists (select 1 from public.lessons where id = _lesson and tutor_id = uid and student_id = _student) then
    raise exception 'That lesson is not yours with this student.';
  end if;
  if _amount_cents is null or _amount_cents not between 1 and 10000000 then raise exception 'Enter an amount.'; end if;
  if _due_on is not null and _due_on < current_date then raise exception 'The due date is in the past.'; end if;
  if char_length(btrim(coalesce(_description, ''))) = 0 then raise exception 'Add a short description.'; end if;
  if (select count(*) from public.invoices where tutor_id = uid and created_at > now() - interval '1 day') >= 50 then
    raise exception 'Too many invoices today.';
  end if;
  insert into public.invoices (tutor_id, student_id, lesson_id, description, amount_cents, currency, due_on)
  values (uid, _student, _lesson, btrim(_description), _amount_cents, s.currency, _due_on)
  returning id into iid;
  perform private.notify_payer(_student, 'New invoice: ' || private.money(_amount_cents, s.currency),
    left(btrim(_description), 120) || coalesce(' · due ' || to_char(_due_on, 'Mon DD'), ''), 'invoice-' || iid);
  return iid;
exception when unique_violation then
  raise exception 'This lesson already has an invoice.';
end $$;

-- Payer says they paid (outside the app). The professional confirms.
create or replace function public.report_invoice_paid(_invoice uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); i public.invoices;
begin
  select * into i from public.invoices where id = _invoice;
  if not found then raise exception 'Invoice not found.'; end if;
  if not (private.is_parent_of(i.student_id) or (i.student_id = uid and not private.is_restricted_student(uid))) then
    raise exception 'Only the person paying can do this.' using errcode = '42501';
  end if;
  if i.status <> 'due' then raise exception 'This invoice is not waiting for payment.'; end if;
  update public.invoices set status = 'reported', reported_by = uid, reported_at = now() where id = _invoice;
  perform private.notify(i.tutor_id, 'payment', 'Payment reported: ' || private.money(i.amount_cents, i.currency),
    left(i.description, 120) || ' · please confirm when you receive it.', '#tutor/payments', null, 'invoice-reported-' || _invoice);
end $$;

create or replace function public.invoice_action(_invoice uuid, _action text)
returns void language plpgsql security definer set search_path = '' as $$
declare i public.invoices;
begin
  select * into i from public.invoices where id = _invoice and tutor_id = (select auth.uid());
  if not found then raise exception 'Invoice not found.'; end if;
  if _action = 'paid' then
    if i.status not in ('due', 'reported') then raise exception 'This invoice can''t be marked paid.'; end if;
    update public.invoices set status = 'paid', paid_at = now() where id = _invoice;
    perform private.notify_payer(i.student_id, 'Payment received: ' || private.money(i.amount_cents, i.currency), left(i.description, 120), 'invoice-paid-' || _invoice);
  elsif _action = 'not_received' then
    if i.status <> 'reported' then raise exception 'Only a reported payment can be sent back.'; end if;
    update public.invoices set status = 'due', reported_by = null, reported_at = null where id = _invoice;
    perform private.notify_payer(i.student_id, 'Payment not received yet: ' || private.money(i.amount_cents, i.currency),
      'The professional has not received this payment. Please check with them.', 'invoice-back-' || _invoice || '-' || extract(epoch from now())::bigint);
  elsif _action = 'void' then
    if i.status = 'paid' then raise exception 'A paid invoice can''t be cancelled.'; end if;
    update public.invoices set status = 'void' where id = _invoice;
  else
    raise exception 'Unknown action.';
  end if;
end $$;

create or replace function public.my_invoices()
returns table (id uuid, tutor_id uuid, tutor_name text, student_id uuid, student_name text, lesson_id uuid, lesson_title text,
               description text, amount_cents int, currency text, status text, due_on date, reported_at timestamptz, paid_at timestamptz,
               created_at timestamptz, can_report boolean, is_tutor boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, i.tutor_id, t.full_name, i.student_id, s.full_name, i.lesson_id, l.title, i.description, i.amount_cents, i.currency, i.status,
         i.due_on, i.reported_at, i.paid_at, i.created_at,
         i.status = 'due' and (private.is_parent_of(i.student_id) or (i.student_id = (select auth.uid()) and not private.is_restricted_student(i.student_id))),
         i.tutor_id = (select auth.uid())
  from public.invoices i join public.profiles t on t.id = i.tutor_id join public.profiles s on s.id = i.student_id
  left join public.lessons l on l.id = i.lesson_id
  where i.tutor_id = (select auth.uid()) or i.student_id = (select auth.uid()) or private.is_parent_of(i.student_id)
  order by i.created_at desc limit 300;
$$;

revoke execute on function public.create_invoice(uuid, uuid, text, int, date), public.report_invoice_paid(uuid),
  public.invoice_action(uuid, text), public.my_invoices() from public, anon;
grant execute on function public.create_invoice(uuid, uuid, text, int, date), public.report_invoice_paid(uuid),
  public.invoice_action(uuid, text), public.my_invoices() to authenticated;

-- ---------------------------------------------------------------- AI tutor limits
alter table public.child_settings add column if not exists allow_ai boolean not null default true;

create table public.ai_usage (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  count int not null default 0,
  primary key (user_id, day)
);
alter table public.ai_usage enable row level security;
create policy "ai usage: own read" on public.ai_usage for select to authenticated using (user_id = (select auth.uid()));
revoke insert, update, delete on public.ai_usage from anon, authenticated;

-- Called by the server, with the user's own sign-in token, before each AI answer.
-- Questions and answers are never stored; only the daily count.
create or replace function public.ai_tutor_begin()
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s public.platform_settings; n int; minor boolean;
begin
  if uid is null or not public.is_active_user() then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  select * into s from public.platform_settings where id;
  if not s.ai_tutor_enabled then return jsonb_build_object('ok', false, 'reason', 'off'); end if;
  minor := private.is_restricted_student(uid);
  if minor and coalesce((select allow_ai from public.child_settings where student_id = uid), true) = false then
    return jsonb_build_object('ok', false, 'reason', 'parent');
  end if;
  insert into public.ai_usage (user_id, day, count) values (uid, current_date, 1)
  on conflict (user_id, day) do update set count = public.ai_usage.count + 1
  where public.ai_usage.count < s.ai_daily_limit
  returning count into n;
  if n is null or n > s.ai_daily_limit then return jsonb_build_object('ok', false, 'reason', 'limit', 'limit', s.ai_daily_limit); end if;
  return jsonb_build_object('ok', true, 'remaining', s.ai_daily_limit - n, 'young', minor);
end $$;
revoke execute on function public.ai_tutor_begin() from public, anon;
grant execute on function public.ai_tutor_begin() to authenticated;

-- Parents can switch the AI tutor off for a child (adds allow_ai to the settings function).
create or replace function public.set_child_ai(_student uuid, _allow boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_student) then raise exception 'Only a linked parent can change this.' using errcode = '42501'; end if;
  insert into public.child_settings (student_id, allow_ai, updated_by, updated_at) values (_student, coalesce(_allow, true), (select auth.uid()), now())
  on conflict (student_id) do update set allow_ai = excluded.allow_ai, updated_by = excluded.updated_by, updated_at = now();
  perform public.audit('family.settings', _student, jsonb_build_object('allow_ai', _allow));
end $$;
revoke execute on function public.set_child_ai(uuid, boolean) from public, anon;
grant execute on function public.set_child_ai(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------- Study Circle messages
create table public.circle_messages (
  id bigint generated always as identity primary key,
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index on public.circle_messages (circle_id, created_at desc);
alter table public.circle_messages enable row level security;
revoke all on public.circle_messages from anon, authenticated; -- read through circle_thread()

-- Who may post: the circle's professional or creator, a parent of a member, or an
-- active student member (students under 18 only if their parent allows chat).
create or replace function private.circle_voice(_circle uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when private.is_circle_owner(_circle) then 'Professional'
    when exists (select 1 from public.circle_members m where m.circle_id = _circle and m.status = 'active' and private.is_parent_of(m.student_id)) then 'Parent'
    when exists (select 1 from public.circle_members m where m.circle_id = _circle and m.status = 'active' and m.student_id = (select auth.uid()))
         and (not private.is_restricted_student((select auth.uid()))
              or coalesce((select allow_chat from public.child_settings where student_id = (select auth.uid())), true)) then 'Student'
    else null end;
$$;
revoke execute on function private.circle_voice(uuid) from public, anon;
grant execute on function private.circle_voice(uuid) to authenticated;

create or replace function public.post_circle_message(_circle uuid, _body text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); c public.study_circles; who text;
begin
  if not public.is_active_user() then raise exception 'Please sign in with an active account.' using errcode = '42501'; end if;
  who := private.circle_voice(_circle);
  if who is null then raise exception 'You can''t post in this Study Circle.' using errcode = '42501'; end if;
  if char_length(btrim(coalesce(_body, ''))) = 0 then raise exception 'Write a message first.'; end if;
  if (select count(*) from public.circle_messages where author_id = uid and created_at > now() - interval '10 minutes') >= 30 then
    raise exception 'Too many messages. Please wait a few minutes.';
  end if;
  insert into public.circle_messages (circle_id, author_id, body) values (_circle, uid, btrim(_body));
  select * into c from public.study_circles where id = _circle;
  if who <> 'Professional' then
    perform private.notify(c.tutor_id, 'circle_message', 'New message in ' || left(c.name, 60), left(btrim(_body), 140), '#tutor/circles', null,
      'circle-msg-' || _circle || '-' || to_char(now(), 'YYYYMMDDHH24'));
  end if;
end $$;

create or replace function public.circle_thread(_circle uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if not private.can_see_circle(_circle) then raise exception 'Study Circle not found.' using errcode = '42501'; end if;
  return jsonb_build_object('can_post', private.circle_voice(_circle) is not null,
    'messages', coalesce((select jsonb_agg(x order by x->>'created_at') from (
      select jsonb_build_object('id', m.id, 'body', m.body, 'created_at', m.created_at, 'mine', m.author_id = uid,
        'author', coalesce(nullif(p.full_name, ''), 'Member'),
        'role', case when m.author_id = c.tutor_id or m.author_id = c.created_by then 'Professional'
                     when exists (select 1 from public.parent_links l join public.circle_members cm on cm.student_id = l.student_id
                                  where l.parent_id = m.author_id and cm.circle_id = c.id) then 'Parent' else 'Student' end) x
      from public.circle_messages m join public.study_circles c on c.id = m.circle_id left join public.profiles p on p.id = m.author_id
      where m.circle_id = _circle order by m.created_at desc limit 100) t), '[]'::jsonb));
end $$;
revoke execute on function public.post_circle_message(uuid, text), public.circle_thread(uuid) from public, anon;
grant execute on function public.post_circle_message(uuid, text), public.circle_thread(uuid) to authenticated;

-- ---------------------------------------------------------------- reports for staff
create or replace function public.admin_reports(_days int default 90)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare since timestamptz;
begin
  perform public.assert_staff(false);
  _days := least(greatest(coalesce(_days, 90), 7), 365);
  since := date_trunc('week', now() - make_interval(days => _days));
  return jsonb_build_object(
    'days', _days,
    'weeks', (select coalesce(jsonb_agg(jsonb_build_object(
        'week', w::date,
        'signups', (select count(*) from public.profiles p where p.created_at >= w and p.created_at < w + interval '1 week'),
        'lessons_completed', (select count(*) from public.lessons l where l.status = 'completed' and l.starts_at >= w and l.starts_at < w + interval '1 week'),
        'lessons_cancelled', (select count(*) from public.lessons l where l.status = 'cancelled' and l.starts_at >= w and l.starts_at < w + interval '1 week'),
        'tickets', (select count(*) from public.support_tickets t where t.created_at >= w and t.created_at < w + interval '1 week'),
        'ai', (select coalesce(sum(a.count), 0) from public.ai_usage a where a.day >= w::date and a.day < (w + interval '1 week')::date)
      ) order by w), '[]'::jsonb)
      from generate_series(since, date_trunc('week', now()), interval '1 week') w),
    'lessons', jsonb_build_object(
      'completed', (select count(*) from public.lessons where status = 'completed' and starts_at >= since),
      'cancelled', (select count(*) from public.lessons where status = 'cancelled' and starts_at >= since),
      'scheduled', (select count(*) from public.lessons where status in ('scheduled', 'pending_parent') and starts_at >= now()),
      'overdue', (select count(*) from public.lessons where status = 'scheduled' and starts_at < now() - interval '1 day')),
    'homework', jsonb_build_object(
      'assignments', (select count(*) from public.assignments where created_at >= since),
      'submissions', (select count(*) from public.homework where created_at >= since),
      'reviewed', (select count(*) from public.homework where created_at >= since and coalesce(feedback, '') <> '')),
    'support', jsonb_build_object(
      'open', (select count(*) from public.support_tickets where status = 'open'),
      'waiting', (select count(*) from public.support_tickets where status = 'waiting'),
      'resolved', (select count(*) from public.support_tickets where status = 'resolved' and updated_at >= since),
      'high', (select count(*) from public.support_tickets where status <> 'resolved' and priority = 'high')),
    'payments', (select jsonb_build_object(
      'currency', (select currency from public.platform_settings where id),
      'paid_cents', coalesce(sum(amount_cents) filter (where status = 'paid' and paid_at >= since), 0),
      'due_cents', coalesce(sum(amount_cents) filter (where status in ('due', 'reported')), 0),
      'invoices', count(*) filter (where created_at >= since)) from public.invoices),
    'ai', jsonb_build_object(
      'requests', (select coalesce(sum(count), 0) from public.ai_usage where day >= since::date),
      'users', (select count(distinct user_id) from public.ai_usage where day >= since::date)),
    'circles', (select count(*) from public.study_circles),
    'subscriptions', (select coalesce(jsonb_object_agg(plan, n), '{}'::jsonb) from (select plan, count(*) n from public.subscriptions where status <> 'cancelled' group by plan) t)
  );
end $$;
revoke execute on function public.admin_reports(int) from public, anon;
grant execute on function public.admin_reports(int) to authenticated;

-- Security overview for super admins.
create or replace function public.security_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  return jsonb_build_object(
    'staff', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.full_name, 'email', p.email,
        'roles', (select jsonb_agg(r.role) from public.user_roles r where r.user_id = p.id and r.role in ('admin', 'super_admin')),
        'mfa', exists (select 1 from auth.mfa_factors f where f.user_id = p.id and f.status = 'verified'),
        'last_sign_in', (select u.last_sign_in_at from auth.users u where u.id = p.id), 'status', p.status) order by p.full_name), '[]'::jsonb)
      from public.profiles p where exists (select 1 from public.user_roles r where r.user_id = p.id and r.role in ('admin', 'super_admin'))),
    'suspended', (select count(*) from public.profiles where status = 'suspended'),
    'users_mfa', (select count(distinct f.user_id) from auth.mfa_factors f where f.status = 'verified'),
    'users', (select count(*) from public.profiles),
    'minors', (select count(*) from public.profiles p where p.birth_date > (current_date - interval '18 years')::date),
    'minors_unlinked', (select count(*) from public.profiles p where p.birth_date > (current_date - interval '18 years')::date
                         and not exists (select 1 from public.parent_links l where l.student_id = p.id)),
    'staff_actions_7d', (select count(*) from public.audit_log where created_at > now() - interval '7 days' and actor_id is not null)
  );
end $$;
revoke execute on function public.security_overview() from public, anon;
grant execute on function public.security_overview() to authenticated;
