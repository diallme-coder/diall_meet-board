-- Every audit entry records its outcome, and assigning a support request is audited too.
-- Entries are written only by checked SECURITY DEFINER functions; users can't call public.audit directly.
-- A refused action is rolled back with its transaction, so refused attempts appear in Supabase API logs
-- (and, for server routes, in security events), not in this table.

create or replace function public.audit(_action text, _target uuid, _details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.audit_log (actor_id, action, target_id, details)
  values ((select auth.uid()), _action, _target,
          jsonb_build_object('outcome', 'success') || coalesce(_details, '{}'::jsonb));
$$;
revoke execute on function public.audit(text, uuid, jsonb) from public, anon, authenticated;

create or replace function public.assign_ticket(_ticket uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_scope('support');
  perform private.assign_ticket__core(_ticket);
  perform public.audit('ticket.assign', null, jsonb_build_object('ticket', _ticket));
end
$$;
