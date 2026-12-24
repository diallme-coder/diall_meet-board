-- 0017 Teaching Studio: notification links point to the new "Lesson materials" pages, archive and delete
-- go through checks, and a table check refuses runnable content written straight into lessons.
-- (Applied as migrations teaching_studio_links and teaching_studio_archive.)

create or replace function private.studio_announce(_pub uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.studio_publications; r record; first boolean;
begin
  select * into p from public.studio_publications where id = _pub;
  if p.status = 'unpublished' or p.publish_at > now() or p.notified_version >= p.version then return; end if;
  first := p.notified_version = 0;
  for r in select m.student_id from public.circle_members m where m.circle_id = p.circle_id and m.status = 'active'
             and (p.audience = 'all' or m.student_id = any (p.student_ids)) loop
    perform private.notify(r.student_id, 'lesson', (case when first then 'New lesson: ' else 'Lesson updated: ' end) || left(p.title, 80),
      'From ' || private.first_name(p.tutor_id) || '.', '#student/learn', null, 'les:' || _pub || ':' || p.version);
    perform private.notify_parents(r.student_id, 'lesson', private.first_name(r.student_id) || (case when first then ' has a new lesson' else '''s lesson was updated' end),
      '“' || left(p.title, 80) || '”.', '#parent/learn', 'les:' || _pub || ':' || p.version);
  end loop;
  update public.studio_publications set status = 'live', notified_version = p.version where id = _pub;
end $$;

create or replace function public.studio_archive_lesson(_id uuid, _archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.studio_lessons set archived = coalesce(_archived, true), updated_at = now() where id = _id and tutor_id = (select auth.uid());
  if not found then raise exception 'Lesson not found.' using errcode = '42501'; end if;
end $$;
revoke execute on function public.studio_archive_lesson(uuid, boolean) from public, anon;
grant execute on function public.studio_archive_lesson(uuid, boolean) to authenticated;

-- A lesson that students can still open can't be deleted (that would remove their copy and progress).
create or replace function public.studio_delete_lesson(_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.studio_lessons where id = _id and tutor_id = (select auth.uid())) then
    raise exception 'Lesson not found.' using errcode = '42501';
  end if;
  if exists (select 1 from public.studio_publications where lesson_id = _id and status <> 'unpublished') then
    raise exception 'Students can still open this lesson. Unpublish it first, or archive it instead.';
  end if;
  delete from public.studio_lessons where id = _id;
  perform public.audit('studio.delete', _id, '{}'::jsonb);
end $$;
revoke execute on function public.studio_delete_lesson(uuid) from public, anon;
grant execute on function public.studio_delete_lesson(uuid) to authenticated;
revoke delete on public.studio_lessons from authenticated;

alter table public.studio_lessons drop constraint if exists studio_lessons_safe;
alter table public.studio_lessons add constraint studio_lessons_safe
  check (not private.studio_unsafe(content) and not private.studio_unsafe(translations) and not private.studio_unsafe(objectives));
