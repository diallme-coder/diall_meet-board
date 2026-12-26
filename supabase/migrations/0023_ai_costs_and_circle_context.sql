-- AI cost monitoring and Study Circle context for the AI Tutor.
--  * private.ai_costs: daily totals per feature and model (requests, errors, tokens, estimated cost).
--    No question or answer text and no user ids are stored; per-student counts stay in public.ai_usage.
--  * public.ai_srv_record: written only by the server (server secret) after each AI request.
--  * public.ai_cost_summary: read by the Super Admin, or admins with the "reports" scope (2FA).
--  * public.ai_tutor_circle: the AI Tutor may use a Study Circle's name and subject as context only for
--    an active member (student) or the circle's tutor. Parents and anyone else are refused.

create table if not exists private.ai_costs (
  day date not null,
  feature text not null check (feature ~ '^[a-z_]{2,30}$'),
  model text not null check (char_length(model) between 1 and 80),
  requests int not null default 0,
  errors int not null default 0,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cost_micros bigint not null default 0,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (day, feature, model)
);

create or replace function public.ai_srv_record(_secret text, _feature text, _model text, _input int, _output int, _cost_micros bigint, _error text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare today date := (now() at time zone 'utc')::date;
begin
  if not private.check_secret('server', _secret) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if _feature !~ '^[a-z_]{2,30}$' then raise exception 'Bad feature.'; end if;
  insert into private.ai_costs as c (day, feature, model, requests, errors, input_tokens, output_tokens, cost_micros, last_error)
  values (today, _feature, left(_model, 80), 1, case when _error is null then 0 else 1 end, greatest(coalesce(_input, 0), 0), greatest(coalesce(_output, 0), 0),
          greatest(coalesce(_cost_micros, 0), 0), case when _error is null then null else left(_error, 30) end)
  on conflict (day, feature, model) do update set requests = c.requests + 1, errors = c.errors + excluded.errors,
    input_tokens = c.input_tokens + excluded.input_tokens, output_tokens = c.output_tokens + excluded.output_tokens,
    cost_micros = c.cost_micros + excluded.cost_micros, last_error = coalesce(excluded.last_error, c.last_error), updated_at = now();
  return jsonb_build_object('cost_today_usd', (select coalesce(sum(cost_micros), 0) from private.ai_costs where day = today) / 1e6);
end $$;
revoke execute on function public.ai_srv_record(text, text, text, int, int, bigint, text) from public, authenticated;
grant execute on function public.ai_srv_record(text, text, text, int, int, bigint, text) to anon;  -- the server calls with the publishable key; the secret is checked inside

create or replace function public.ai_cost_summary(_days int default 30)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d int := least(greatest(coalesce(_days, 30), 1), 90); since date := (now() at time zone 'utc')::date - (least(greatest(coalesce(_days, 30), 1), 90) - 1);
begin
  perform public.assert_staff(false);
  perform private.require_scope('reports');
  return jsonb_build_object(
    'days', d,
    'totals', (select jsonb_build_object('requests', coalesce(sum(requests), 0), 'errors', coalesce(sum(errors), 0), 'input_tokens', coalesce(sum(input_tokens), 0),
               'output_tokens', coalesce(sum(output_tokens), 0), 'cost_usd', coalesce(sum(cost_micros), 0) / 1e6) from private.ai_costs where day >= since),
    'by_feature', (select coalesce(jsonb_agg(x order by x.cost_usd desc), '[]'::jsonb) from (
       select feature, sum(requests) as requests, sum(errors) as errors, sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(cost_micros) / 1e6 as cost_usd
         from private.ai_costs where day >= since group by feature) x),
    'by_day', (select coalesce(jsonb_agg(x order by x.day), '[]'::jsonb) from (
       select day, sum(requests) as requests, sum(errors) as errors, sum(cost_micros) / 1e6 as cost_usd from private.ai_costs where day >= since group by day) x),
    'students_today', (select count(*) from public.ai_usage where day = current_date),
    'questions_today', (select coalesce(sum(count), 0) from public.ai_usage where day = current_date));
end $$;
revoke execute on function public.ai_cost_summary(int) from public, anon;
grant execute on function public.ai_cost_summary(int) to authenticated;

create or replace function public.ai_tutor_circle(_circle uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); c public.study_circles;
begin
  if me is null or not public.is_active_user() then raise exception 'Please sign in.' using errcode = '42501'; end if;
  select * into c from public.study_circles where id = _circle;
  if not found or not (c.tutor_id = me or exists (select 1 from public.circle_members m where m.circle_id = c.id and m.student_id = me and m.status = 'active')) then
    raise exception 'You can only use a Study Circle you belong to.' using errcode = '42501';
  end if;
  return jsonb_build_object('name', c.name, 'subject', c.subject);
end $$;
revoke execute on function public.ai_tutor_circle(uuid) from public, anon;
grant execute on function public.ai_tutor_circle(uuid) to authenticated;
