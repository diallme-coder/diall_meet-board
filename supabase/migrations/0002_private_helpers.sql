-- Move helpers that take another user's id out of the API (PostgREST only exposes "public").
-- Policies reference functions by id, so they keep working.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.user_has_role(uuid, public.app_role) set schema private;
alter function public.works_with(uuid, uuid) set schema private;
revoke execute on function private.user_has_role(uuid, public.app_role) from public, anon;
revoke execute on function private.works_with(uuid, uuid) from public, anon;
grant execute on function private.user_has_role(uuid, public.app_role) to authenticated;
grant execute on function private.works_with(uuid, uuid) to authenticated;

create or replace function public.get_display_names(_ids uuid[])
returns table (id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name from public.profiles p
  where p.id = any(_ids) and (
       p.id = (select auth.uid())
    or public.is_staff()
    or private.user_has_role(p.id, 'tutor')
    or exists (select 1 from public.tutoring_requests r where r.student_id = p.id and (r.tutor_id = (select auth.uid()) or (r.status = 'open' and r.tutor_id is null and public.has_role('tutor'))))
    or exists (select 1 from public.tutoring_requests r where r.tutor_id = p.id and r.student_id = (select auth.uid()))
    or exists (select 1 from public.meeting_participants a join public.meeting_participants b on a.meeting_id = b.meeting_id
               where a.user_id = p.id and b.user_id = (select auth.uid()))
    or exists (select 1 from public.meetings m join public.meeting_participants b on b.meeting_id = m.id
               where (m.host_id = p.id and b.user_id = (select auth.uid())) or (m.host_id = (select auth.uid()) and b.user_id = p.id))
  );
$$;
revoke execute on function public.get_display_names(uuid[]) from public, anon;
grant execute on function public.get_display_names(uuid[]) to authenticated;
