CREATE OR REPLACE FUNCTION public.get_companion_controls(p_companion_id uuid)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype; controls public.companion_controls%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  controls:=companion_private.ensure_companion_controls(actor.id,p_companion_id);
  return query select companion_private.controls_payload(controls);
exception when no_data_found then return;
end $function$
;
-- called by: companion_api, service_role
