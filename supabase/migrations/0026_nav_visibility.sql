-- Super Admin chooses which sidebar menu items are hidden for students, tutors and parents.
-- Hidden items leave the sidebar only; page access rules are unchanged.
-- Shape: { "student": ["ai","calendar"], "tutor": [...], "parent": [...] }

alter table public.platform_settings
  add column if not exists nav_hidden jsonb not null default '{}'::jsonb
    check (jsonb_typeof(nav_hidden) = 'object');

create or replace function public.set_nav_hidden(_hidden jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r text; v jsonb;
begin
  perform public.assert_staff(true);
  if jsonb_typeof(_hidden) <> 'object' then raise exception 'Menu settings must be an object.'; end if;
  for r in select jsonb_object_keys(_hidden) loop
    if r not in ('student', 'tutor', 'parent') then raise exception 'Unknown role: %', r; end if;
    v := _hidden -> r;
    if jsonb_typeof(v) <> 'array' then raise exception 'Menu list for % must be an array.', r; end if;
  end loop;
  update public.platform_settings
     set nav_hidden = _hidden, updated_by = (select auth.uid()), updated_at = now()
   where id;
  perform public.audit('settings.nav_hidden', null, _hidden);
end $$;

revoke execute on function public.set_nav_hidden(jsonb) from public, anon;
grant execute on function public.set_nav_hidden(jsonb) to authenticated;
