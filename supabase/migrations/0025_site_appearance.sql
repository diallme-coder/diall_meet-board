-- Site-wide appearance set by a super admin: sidebar style and colour theme.
-- 'choice' means nothing is forced: each person keeps their own sidebar and theme.
-- Not applied to the remote project yet; apply after approval.

alter table public.platform_settings
  add column if not exists sidebar_style text not null default 'choice'
    check (sidebar_style in ('choice', 'full', 'rail', 'compact')),
  add column if not exists site_theme text not null default 'choice'
    check (site_theme in ('choice', 'light', 'dark'));

create or replace function public.set_site_appearance(_sidebar text, _theme text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.assert_staff(true);
  if _sidebar not in ('choice', 'full', 'rail', 'compact') then raise exception 'Choose a sidebar style.'; end if;
  if _theme not in ('choice', 'light', 'dark') then raise exception 'Choose a theme.'; end if;
  update public.platform_settings
     set sidebar_style = _sidebar, site_theme = _theme,
         updated_by = (select auth.uid()), updated_at = now()
   where id;
  perform public.audit('settings.appearance', null, jsonb_build_object('sidebar', _sidebar, 'theme', _theme));
end $$;

revoke execute on function public.set_site_appearance(text, text) from public, anon;
grant execute on function public.set_site_appearance(text, text) to authenticated;
