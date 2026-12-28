-- SmartMemory (phases 1-3): flashcards, tutor approval, and a spaced-repetition scheduler that runs in SQL.
--  * public.sm_cards: flashcards written by a circle's tutor. Only "approved" cards reach students.
--  * public.sm_reviews: one schedule row per student and card (due date, interval, ease). Students never write it directly.
--  * public.sm_review_log: review history used for streaks and accuracy. Written only by sm_rate_card.
--  * No AI calls here. The scheduler is plain SQL, so a review never costs an AI request.

-- ---------- tables ----------
create table if not exists public.sm_cards (
  id uuid primary key default gen_random_uuid(),
  tutor_id uuid not null references public.profiles (id) on delete cascade,
  circle_id uuid not null references public.study_circles (id) on delete cascade,
  subject text not null check (char_length(subject) between 1 and 80),
  level text not null check (level in ('kindergarten', 'elementary', 'middle', 'high', 'college', 'adult')),
  kind text not null default 'qa' check (kind in ('qa', 'vocabulary', 'formula', 'fill_blank')),
  front text not null check (char_length(front) between 1 and 500),
  back text not null check (char_length(back) between 1 and 800),
  hint text check (hint is null or char_length(hint) <= 200),
  lang text not null default 'en' check (lang ~ '^[a-z]{2}(-[A-Za-z]{2,4})?$'),
  status text not null default 'draft' check (status in ('draft', 'approved', 'archived')),
  approved_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists sm_cards_circle_idx on public.sm_cards (circle_id, status);

create table if not exists public.sm_reviews (
  card_id uuid not null references public.sm_cards (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  due_on date not null default current_date,
  interval_days int not null default 0 check (interval_days >= 0),
  ease numeric(4, 2) not null default 2.50 check (ease >= 1.30 and ease <= 4.00),
  reps int not null default 0 check (reps >= 0),
  lapses int not null default 0 check (lapses >= 0),
  last_rating text check (last_rating in ('again', 'hard', 'good', 'easy')),
  last_reviewed_at timestamptz,
  primary key (card_id, student_id)
);
create index if not exists sm_reviews_due_idx on public.sm_reviews (student_id, due_on);

create table if not exists public.sm_review_log (
  id bigint generated always as identity primary key,
  card_id uuid not null references public.sm_cards (id) on delete cascade,
  student_id uuid not null references public.profiles (id) on delete cascade,
  rating text not null check (rating in ('again', 'hard', 'good', 'easy')),
  prev_interval int not null,
  new_interval int not null,
  reviewed_at timestamptz not null default now()
);
create index if not exists sm_review_log_student_idx on public.sm_review_log (student_id, reviewed_at);

-- ---------- scheduler (no AI) ----------
-- Steps for the first correct answers follow the suggested ladder: day 1, 3, 7, 14, 30.
-- After the ladder, the interval grows by the card's ease. "Again" restarts the card today.
-- "Hard" grows it slowly and lowers ease. "Easy" grows it faster and raises ease.
create or replace function private.sm_schedule(_interval int, _ease numeric, _reps int, _rating text)
returns table (new_interval int, new_ease numeric, new_reps int, new_lapse int)
language plpgsql immutable set search_path = '' as $$
declare
  ladder int[] := array[1, 3, 7, 14, 30];
  r int := _reps + 1;
  base int;
begin
  if _rating = 'again' then
    return query select 0, greatest(1.30, _ease - 0.20)::numeric(4, 2), 0, 1;
  elsif _rating = 'hard' then
    return query select greatest(1, round(greatest(_interval, 1) * 1.2))::int,
                        greatest(1.30, _ease - 0.15)::numeric(4, 2), r, 0;
  elsif _rating = 'good' then
    base := case when r <= 5 then ladder[r] else round(greatest(_interval, 1) * _ease)::int end;
    return query select greatest(1, base), _ease, r, 0;
  elsif _rating = 'easy' then
    base := case when r <= 5 then ladder[r] else round(greatest(_interval, 1) * _ease)::int end;
    return query select greatest(1, round(base * 1.3))::int, least(4.00, _ease + 0.15)::numeric(4, 2), r, 0;
  end if;
  raise exception 'Bad rating.';
end $$;

-- ---------- access helpers ----------
create or replace function private.sm_student_can_see(_card uuid, _uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.sm_cards c
     join public.circle_members m on m.circle_id = c.circle_id
    where c.id = _card and c.status = 'approved' and m.student_id = _uid and m.status = 'active');
$$;

-- ---------- RLS ----------
alter table public.sm_cards enable row level security;
alter table public.sm_reviews enable row level security;
alter table public.sm_review_log enable row level security;

create policy "sm cards: tutor reads own" on public.sm_cards for select to authenticated using (tutor_id = (select auth.uid()));
create policy "sm cards: student reads approved in circle" on public.sm_cards for select to authenticated
  using (status = 'approved' and exists (select 1 from public.circle_members m where m.circle_id = sm_cards.circle_id and m.student_id = (select auth.uid()) and m.status = 'active'));
create policy "sm reviews: student reads own" on public.sm_reviews for select to authenticated using (student_id = (select auth.uid()));
create policy "sm review log: student reads own" on public.sm_review_log for select to authenticated using (student_id = (select auth.uid()));

revoke insert, update, delete on public.sm_cards, public.sm_reviews, public.sm_review_log from anon, authenticated;

-- ---------- RPCs ----------
create or replace function public.sm_create_card(_circle uuid, _subject text, _level text, _kind text, _front text, _back text, _hint text default null, _lang text default 'en')
returns uuid language plpgsql security definer set search_path = '' as $$
declare new_id uuid;
begin
  if not public.is_active_user() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if not private.is_circle_owner(_circle) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  insert into public.sm_cards (tutor_id, circle_id, subject, level, kind, front, back, hint, lang)
  values ((select auth.uid()), _circle, trim(_subject), _level, coalesce(_kind, 'qa'), trim(_front), trim(_back), nullif(trim(coalesce(_hint, '')), ''), coalesce(nullif(_lang, ''), 'en'))
  returning id into new_id;
  return new_id;
end $$;

create or replace function public.sm_set_card_status(_card uuid, _status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if _status not in ('approved', 'archived', 'draft') then raise exception 'Bad status.'; end if;
  if not exists (select 1 from public.sm_cards c where c.id = _card and c.tutor_id = (select auth.uid())) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  update public.sm_cards set status = _status, approved_at = case when _status = 'approved' then now() else null end where id = _card;
end $$;

create or replace function public.sm_tutor_cards(_circle uuid)
returns setof public.sm_cards language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_circle_owner(_circle) then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return query select * from public.sm_cards c where c.circle_id = _circle and c.tutor_id = (select auth.uid()) order by c.created_at desc limit 500;
end $$;

-- Cards due today for the signed-in student: new cards first, then overdue cards.
create or replace function public.sm_due_cards(_limit int default 30)
returns table (card_id uuid, subject text, level text, kind text, front text, back text, hint text, due_on date, interval_days int, is_new boolean)
language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid());
begin
  if not public.is_active_user() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  return query
  select c.id, c.subject, c.level, c.kind, c.front, c.back, c.hint, coalesce(r.due_on, current_date), coalesce(r.interval_days, 0), r.card_id is null
    from public.sm_cards c
    join public.circle_members m on m.circle_id = c.circle_id and m.student_id = uid and m.status = 'active'
    left join public.sm_reviews r on r.card_id = c.id and r.student_id = uid
   where c.status = 'approved' and (r.card_id is null or r.due_on <= current_date)
   order by (r.card_id is not null), coalesce(r.due_on, current_date), c.created_at
   limit least(greatest(coalesce(_limit, 30), 1), 100);
end $$;

-- Record one answer. The scheduler decides the next interval; no AI request is made.
create or replace function public.sm_rate_card(_card uuid, _rating text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  cur public.sm_reviews%rowtype;
  s record;
  prev_interval int := 0;
begin
  if not public.is_active_user() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  if _rating not in ('again', 'hard', 'good', 'easy') then raise exception 'Bad rating.'; end if;
  if not private.sm_student_can_see(_card, uid) then raise exception 'Not allowed.' using errcode = '42501'; end if;

  select * into cur from public.sm_reviews r where r.card_id = _card and r.student_id = uid;
  if found then
    prev_interval := cur.interval_days;
    select * into s from private.sm_schedule(cur.interval_days, cur.ease, cur.reps, _rating);
  else
    select * into s from private.sm_schedule(0, 2.50, 0, _rating);
  end if;

  insert into public.sm_reviews as r (card_id, student_id, due_on, interval_days, ease, reps, lapses, last_rating, last_reviewed_at)
  values (_card, uid, current_date + s.new_interval, s.new_interval, s.new_ease, s.new_reps, coalesce(cur.lapses, 0) + s.new_lapse, _rating, now())
  on conflict (card_id, student_id) do update set due_on = excluded.due_on, interval_days = excluded.interval_days, ease = excluded.ease,
    reps = excluded.reps, lapses = excluded.lapses, last_rating = excluded.last_rating, last_reviewed_at = excluded.last_reviewed_at;

  insert into public.sm_review_log (card_id, student_id, rating, prev_interval, new_interval) values (_card, uid, _rating, prev_interval, s.new_interval);
  return jsonb_build_object('due_on', current_date + s.new_interval, 'interval_days', s.new_interval);
end $$;

-- Student dashboard numbers. Counts only; no answer text.
create or replace function public.sm_dashboard()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  streak int := 0;
  d date := current_date;
begin
  if not public.is_active_user() then raise exception 'Not allowed.' using errcode = '42501'; end if;
  -- streak: consecutive days with at least one review, counting back from today (or yesterday if today has none yet)
  if not exists (select 1 from public.sm_review_log l where l.student_id = uid and l.reviewed_at::date = d) then d := d - 1; end if;
  while exists (select 1 from public.sm_review_log l where l.student_id = uid and l.reviewed_at::date = d) loop
    streak := streak + 1;
    d := d - 1;
  end loop;
  return jsonb_build_object(
    'due_today', (select count(*) from public.sm_due_cards(100)),
    'new_cards', (select count(*) from public.sm_due_cards(100) x where x.is_new),
    'mastered', (select count(*) from public.sm_reviews r where r.student_id = uid and r.reps >= 5 and r.lapses = 0 and r.interval_days >= 30),
    'needs_practice', (select count(*) from public.sm_reviews r where r.student_id = uid and (r.last_rating = 'again' or r.lapses > 0)),
    'reviewed_today', (select count(*) from public.sm_review_log l where l.student_id = uid and l.reviewed_at::date = current_date),
    'streak_days', streak);
end $$;

revoke execute on function private.sm_schedule(int, numeric, int, text) from public, anon, authenticated;
revoke execute on function private.sm_student_can_see(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.sm_create_card(uuid, text, text, text, text, text, text, text) from public, anon;
revoke execute on function public.sm_set_card_status(uuid, text) from public, anon;
revoke execute on function public.sm_tutor_cards(uuid) from public, anon;
revoke execute on function public.sm_due_cards(int) from public, anon;
revoke execute on function public.sm_rate_card(uuid, text) from public, anon;
revoke execute on function public.sm_dashboard() from public, anon;
grant execute on function public.sm_create_card(uuid, text, text, text, text, text, text, text) to authenticated;
grant execute on function public.sm_set_card_status(uuid, text) to authenticated;
grant execute on function public.sm_tutor_cards(uuid) to authenticated;
grant execute on function public.sm_due_cards(int) to authenticated;
grant execute on function public.sm_rate_card(uuid, text) to authenticated;
grant execute on function public.sm_dashboard() to authenticated;
