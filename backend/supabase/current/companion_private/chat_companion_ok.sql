CREATE OR REPLACE FUNCTION companion_private.chat_companion_ok(p_owner uuid, p_companion uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.companions c where c.id = p_companion and c.owner_id = p_owner
    and c.status not in ('DELETED', 'QUARANTINED') and c.current_identity_version_id is not null)
$function$
;
-- called by: nobody but other functions
