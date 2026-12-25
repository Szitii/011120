CREATE OR REPLACE FUNCTION public.get_companion_import_review(p_import_id uuid)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype; found_import companion_private.companion_imports%rowtype;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  select * into found_import from companion_private.companion_imports where id=p_import_id and owner_id=actor.id;
  if not found then return; end if;
  return query select companion_private.import_review_payload(found_import);
end $function$
;
-- called by: companion_api, service_role
