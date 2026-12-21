-- Live Translation: language preferences, parental control for a child's speech, a server gate with daily limits,
-- and optional saved transcripts (off unless a Super Admin sets a retention period, the host turns it on and
-- each speaker agrees). Nothing here stores audio.

-- ---------------------------------------------------------------- platform settings (Super Admin)
create table if not exists private.translation_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  daily_chars int not null default 150000 check (daily_chars between 0 and 2000000),
  languages text[] not null default '{en,fr,es,ar,pt,zh,de,it,ru,hi}'
    check (cardinality(languages) between 1 and 60),
  transcript_retention_days int not null default 0 check (transcript_retention_days between 0 and 90),
  updated_by uuid references public.profiles (id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into private.translation_settings (id) values (true) on conflict do nothing;

create or replace function public.translation_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('enabled', s.enabled, 'languages', to_jsonb(s.languages), 'daily_chars', s.daily_chars,
                            'transcript_retention_days', s.transcript_retention_days)
    from private.translation_settings s where s.id;
$$;
revoke execute on function public.translation_settings() from public, anon;
grant execute on function public.translation_settings() to authenticated;

create or replace function public.update_translation_settings(_s jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; l text;
begin
  perform public.assert_staff(true);
  perform private.require_stepup();
  if _s is null or jsonb_typeof(_s) <> 'object' then raise exception 'Nothing to save.'; end if;
  for k in select jsonb_object_keys(_s) loop
    if k not in ('enabled', 'daily_chars', 'languages', 'transcript_retention_days') then raise exception 'Unknown setting: %', k; end if;
  end loop;
  if _s ? 'languages' then
    if jsonb_typeof(_s->'languages') <> 'array' or jsonb_array_length(_s->'languages') not between 1 and 60 then raise exception 'List between 1 and 60 languages.'; end if;
    for l in select jsonb_array_elements_text(_s->'languages') loop
      if l !~ '^[a-z]{2,3}$' then raise exception 'Languages are two- or three-letter codes such as en or fr.'; end if;
    end loop;
  end if;
  update private.translation_settings set
    enabled = case when _s ? 'enabled' then (_s->>'enabled')::boolean else enabled end,
    daily_chars = case when _s ? 'daily_chars' then (_s->>'daily_chars')::int else daily_chars end,
    languages = case when _s ? 'languages' then (select array_agg(distinct x) from jsonb_array_elements_text(_s->'languages') x) else languages end,
    transcript_retention_days = case when _s ? 'transcript_retention_days' then (_s->>'transcript_retention_days')::int else transcript_retention_days end,
    updated_by = (select auth.uid()), updated_at = now()
  where id;
  perform public.audit('translation.settings', null, _s);
end $$;
revoke execute on function public.update_translation_settings(jsonb) from public, anon;
grant execute on function public.update_translation_settings(jsonb) to authenticated;

-- ---------------------------------------------------------------- parental control for a child's own speech
-- off: the child's speech is never converted to text. on_device: only when the browser can do it on the
-- computer itself (audio stays there). on: the browser may use its online speech service.
alter table public.child_settings add column if not exists speech_translation text not null default 'on_device'
  check (speech_translation in ('off', 'on_device', 'on'));

create or replace function public.set_child_translation(_student uuid, _mode text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_parent_of(_student) then raise exception 'Only a linked parent can change this.' using errcode = '42501'; end if;
  if _mode not in ('off', 'on_device', 'on') then raise exception 'Unknown setting.'; end if;
  insert into public.child_settings (student_id, speech_translation, updated_by, updated_at) values (_student, _mode, (select auth.uid()), now())
  on conflict (student_id) do update set speech_translation = excluded.speech_translation, updated_by = excluded.updated_by, updated_at = now();
  perform public.audit('family.settings', _student, jsonb_build_object('speech_translation', _mode));
end $$;
revoke execute on function public.set_child_translation(uuid, text) from public, anon;
grant execute on function public.set_child_translation(uuid, text) to authenticated;

-- ---------------------------------------------------------------- each person's preferences
create table if not exists public.translation_prefs (
  user_id uuid primary key references public.profiles (id) on delete cascade default auth.uid(),
  listen_lang text not null default 'en' check (listen_lang ~ '^[a-z]{2,3}$'),
  speak_lang text not null default 'en' check (speak_lang ~ '^[a-z]{2,3}$'),
  mode text not null default 'subtitles' check (mode in ('subtitles', 'audio', 'both', 'off')),
  show_original boolean not null default false,
  subtitle_size text not null default 'm' check (subtitle_size in ('s', 'm', 'l', 'xl')),
  voice_volume int not null default 80 check (voice_volume between 0 and 100),
  mute_original boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.translation_prefs enable row level security;
drop policy if exists "translation prefs: own" on public.translation_prefs;
create policy "translation prefs: own" on public.translation_prefs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.translation_prefs to authenticated;

-- ---------------------------------------------------------------- the server's gate
create table if not exists private.translation_usage (
  user_id uuid not null references public.profiles (id) on delete cascade,
  day date not null default current_date,
  chars int not null default 0,
  requests int not null default 0,
  primary key (user_id, day)
);

-- Called by our server, as the signed-in user, before every translation. Checks that the person may be in the
-- meeting right now (participant, host, or a parent of a child in it), the platform switch, a child's parental
-- setting, and the daily character limit. kind: caption (their own speech), document (shared material),
-- tutor (AI Tutor help in the meeting; the server also runs ai_tutor_begin for its limits and parent switch).
create or replace function public.translation_begin(p_code text, p_chars int, p_kind text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  uid uuid := (select auth.uid()); s private.translation_settings; r jsonb; m public.meetings; minor boolean;
  mode text := 'on'; obs boolean := false; host boolean := false; used int; st text;
begin
  if uid is null or not public.is_active_user() then return jsonb_build_object('ok', false, 'reason', 'signin'); end if;
  if p_kind not in ('caption', 'document', 'tutor') or p_chars is null or p_chars not between 1 and 20000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  select * into s from private.translation_settings where id;
  if not s.enabled then return jsonb_build_object('ok', false, 'reason', 'off'); end if;

  r := private.join_meeting_base(p_code);
  select * into m from public.meetings where code = p_code;
  if r ->> 'status' = 'allowed' then
    host := coalesce((r ->> 'host')::boolean, false);
    if found and not host and m.waiting_room then
      select a.status into st from public.meeting_admissions a where a.meeting_id = m.id and a.user_id = uid;
      if coalesce(st, '') <> 'admitted' then return jsonb_build_object('ok', false, 'reason', 'meeting'); end if;
    end if;
  elsif r ->> 'status' = 'open' then
    null; -- a quick meeting room without a booking: signed-in adults only (children are refused by join_meeting_base)
  elsif found and m.kind in ('lesson', 'circle') and public.has_role('parent') and exists (
      select 1 from public.parent_links l where l.parent_id = uid and private.child_in_meeting(m.id, l.student_id)) then
    obs := true; -- a parent watching their child's session
  else
    return jsonb_build_object('ok', false, 'reason', 'meeting');
  end if;

  minor := private.is_restricted_student(uid);
  if minor then
    mode := coalesce((select speech_translation from public.child_settings where student_id = uid), 'on_device');
    if p_kind = 'caption' and mode = 'off' then return jsonb_build_object('ok', false, 'reason', 'parent'); end if;
  end if;

  insert into private.translation_usage (user_id, day, chars, requests) values (uid, current_date, p_chars, 1)
  on conflict (user_id, day) do update set chars = private.translation_usage.chars + excluded.chars, requests = private.translation_usage.requests + 1
  returning chars into used;
  if used > s.daily_chars then
    update private.translation_usage set chars = chars - p_chars where user_id = uid and day = current_date;
    return jsonb_build_object('ok', false, 'reason', 'limit');
  end if;
  return jsonb_build_object('ok', true, 'minor', minor, 'speech', mode, 'observer', obs, 'host', host,
    'languages', to_jsonb(s.languages), 'remaining', s.daily_chars - used,
    'level', (select grade_level from public.profiles where id = uid), 'child', private.is_child(uid));
end $$;
revoke execute on function public.translation_begin(text, int, text) from public, anon;
grant execute on function public.translation_begin(text, int, text) to authenticated;

-- What the meeting page needs to know about the caller: the child's speech setting and the transcript state.
create or replace function public.translation_context(p_code text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); m public.meetings; s private.translation_settings;
begin
  select * into s from private.translation_settings where id;
  select * into m from public.meetings where code = p_code;
  return jsonb_build_object(
    'enabled', s.enabled, 'languages', to_jsonb(s.languages), 'signed_in', uid is not null,
    'minor', uid is not null and private.is_restricted_student(uid),
    'speech', case when uid is not null and private.is_restricted_student(uid)
                   then coalesce((select speech_translation from public.child_settings where student_id = uid), 'on_device') else 'on' end,
    'transcripts', case when m.id is null or s.transcript_retention_days = 0 then 'unavailable' else m.transcripts end,
    'retention_days', s.transcript_retention_days,
    'host', m.id is not null and m.host_id = uid,
    'consented', m.id is not null and uid is not null and exists (select 1 from public.transcript_consents c where c.meeting_id = m.id and c.user_id = uid));
end $$;

-- ---------------------------------------------------------------- optional saved transcripts
alter table public.meetings add column if not exists transcripts text not null default 'off' check (transcripts in ('off', 'consent'));

create table if not exists public.transcript_consents (
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  consented_at timestamptz not null default now(),
  primary key (meeting_id, user_id)
);
alter table public.transcript_consents enable row level security;
drop policy if exists "transcript consents: own or host" on public.transcript_consents;
create policy "transcript consents: own or host" on public.transcript_consents for select to authenticated
  using (user_id = (select auth.uid()) or public.is_meeting_host(meeting_id));
revoke insert, update, delete on public.transcript_consents from authenticated, anon;

create table if not exists public.transcript_lines (
  id bigint generated always as identity primary key,
  meeting_id uuid not null references public.meetings (id) on delete cascade,
  speaker_id uuid not null references public.profiles (id) on delete cascade,
  lang text not null check (lang ~ '^[a-z]{2,3}$'),
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists transcript_lines_meeting on public.transcript_lines (meeting_id, created_at);
create index if not exists transcript_lines_expiry on public.transcript_lines (expires_at);
alter table public.transcript_lines enable row level security;
-- Readers: the host, the speaker, people in the meeting who agreed to saving, and parents of a child in it.
-- Administrators get no access (private tutoring content).
drop policy if exists "transcript lines: meeting members" on public.transcript_lines;
create policy "transcript lines: meeting members" on public.transcript_lines for select to authenticated
  using (expires_at > now() and (
    speaker_id = (select auth.uid()) or public.is_meeting_host(meeting_id)
    or exists (select 1 from public.transcript_consents c where c.meeting_id = transcript_lines.meeting_id and c.user_id = (select auth.uid()))
    or exists (select 1 from public.parent_links l where l.parent_id = (select auth.uid()) and private.child_in_meeting(transcript_lines.meeting_id, l.student_id))));
revoke insert, update, delete on public.transcript_lines from authenticated, anon;

create or replace function public.set_meeting_transcripts(_meeting uuid, _mode text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_meeting_host(_meeting) then raise exception 'Only the host can change this.' using errcode = '42501'; end if;
  if _mode not in ('off', 'consent') then raise exception 'Unknown setting.'; end if;
  if _mode = 'consent' and (select transcript_retention_days from private.translation_settings where id) = 0 then
    raise exception 'Saving transcripts is turned off for this platform.';
  end if;
  update public.meetings set transcripts = _mode where id = _meeting;
  if _mode = 'off' then delete from public.transcript_consents where meeting_id = _meeting; end if;
  perform public.audit('meeting.transcripts', _meeting, jsonb_build_object('mode', _mode));
end $$;
revoke execute on function public.set_meeting_transcripts(uuid, text) from public, anon;
grant execute on function public.set_meeting_transcripts(uuid, text) to authenticated;

create or replace function public.set_transcript_consent(p_code text, p_yes boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); m public.meetings;
begin
  if uid is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into m from public.meetings where code = p_code;
  if not found or (private.join_meeting_base(p_code) ->> 'status') <> 'allowed' then raise exception 'You are not in this meeting.' using errcode = '42501'; end if;
  if coalesce(p_yes, false) then
    if m.transcripts <> 'consent' then raise exception 'The host has not turned on saved transcripts.'; end if;
    insert into public.transcript_consents (meeting_id, user_id) values (m.id, uid) on conflict do nothing;
  else
    delete from public.transcript_consents where meeting_id = m.id and user_id = uid;
    delete from public.transcript_lines where meeting_id = m.id and speaker_id = uid; -- withdrawing removes their lines
  end if;
end $$;
revoke execute on function public.set_transcript_consent(text, boolean) from public, anon;
grant execute on function public.set_transcript_consent(text, boolean) to authenticated;

-- A speaker saves their own line, only when all the conditions above hold.
create or replace function public.save_transcript_line(p_code text, p_lang text, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); m public.meetings; days int; recent int;
begin
  select transcript_retention_days into days from private.translation_settings where id;
  select * into m from public.meetings where code = p_code;
  if uid is null or not found or days = 0 or m.transcripts <> 'consent'
     or (private.join_meeting_base(p_code) ->> 'status') <> 'allowed'
     or not exists (select 1 from public.transcript_consents c where c.meeting_id = m.id and c.user_id = uid) then
    raise exception 'Saving is not on for you in this meeting.' using errcode = '42501';
  end if;
  if private.is_restricted_student(uid) and coalesce((select speech_translation from public.child_settings where student_id = uid), 'on_device') = 'off' then
    raise exception 'Not allowed by your parent''s settings.' using errcode = '42501';
  end if;
  if p_lang !~ '^[a-z]{2,3}$' or char_length(btrim(coalesce(p_body, ''))) not between 1 and 1000 then raise exception 'Bad line.'; end if;
  select count(*) into recent from public.transcript_lines where speaker_id = uid and created_at > now() - interval '1 minute';
  if recent >= 60 then raise exception 'Too many lines.' using errcode = '54000'; end if;
  insert into public.transcript_lines (meeting_id, speaker_id, lang, body, expires_at)
  values (m.id, uid, p_lang, btrim(p_body), now() + make_interval(days => days));
end $$;
revoke execute on function public.save_transcript_line(text, text, text) from public, anon;
grant execute on function public.save_transcript_line(text, text, text) to authenticated;

create or replace function public.delete_meeting_transcript(_meeting uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_meeting_host(_meeting) then raise exception 'Only the host can delete the transcript.' using errcode = '42501'; end if;
  delete from public.transcript_lines where meeting_id = _meeting;
  perform public.audit('meeting.transcript_deleted', _meeting, '{}'::jsonb);
end $$;
revoke execute on function public.delete_meeting_transcript(uuid) from public, anon;
grant execute on function public.delete_meeting_transcript(uuid) to authenticated;

revoke execute on function public.translation_context(text) from public, anon;
grant execute on function public.translation_context(text) to authenticated;

-- Expired lines are removed every hour.
create or replace function private.purge_transcripts() returns void language sql security definer set search_path = '' as $$
  delete from public.transcript_lines where expires_at <= now();
  delete from private.translation_usage where day < current_date - 31;
$$;
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('ssc-purge-transcripts') where exists (select 1 from cron.job where jobname = 'ssc-purge-transcripts');
    perform cron.schedule('ssc-purge-transcripts', '17 * * * *', 'select private.purge_transcripts()');
  end if;
end $$;

-- ---------------------------------------------------------------- the meeting page knows the code, not the id
create or replace function public.set_meeting_transcripts_by_code(p_code text, _mode text)
returns void language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  select id into mid from public.meetings where code = p_code;
  if mid is null then raise exception 'Saved transcripts need a scheduled meeting.'; end if;
  perform public.set_meeting_transcripts(mid, _mode);
end $$;
revoke execute on function public.set_meeting_transcripts_by_code(text, text) from public, anon;
grant execute on function public.set_meeting_transcripts_by_code(text, text) to authenticated;

create or replace function public.delete_transcript_by_code(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare mid uuid;
begin
  select id into mid from public.meetings where code = p_code;
  if mid is null then raise exception 'No saved transcript.'; end if;
  perform public.delete_meeting_transcript(mid);
end $$;
revoke execute on function public.delete_transcript_by_code(text) from public, anon;
grant execute on function public.delete_transcript_by_code(text) to authenticated;

-- Runs as the caller (security invoker), so the table's reading rules apply; adds speakers' first names.
create or replace function public.meeting_transcript_by_code(p_code text)
returns table (created_at timestamptz, speaker text, lang text, body text)
language sql stable security invoker set search_path = '' as $$
  select l.created_at, private.first_name(l.speaker_id), l.lang, l.body
    from public.transcript_lines l join public.meetings m on m.id = l.meeting_id
   where m.code = p_code
   order by l.created_at
   limit 5000;
$$;
revoke execute on function public.meeting_transcript_by_code(text) from public, anon;
grant execute on function public.meeting_transcript_by_code(text) to authenticated;
