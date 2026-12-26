CREATE OR REPLACE FUNCTION companion_private.support_read_at(p_owner uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select f.owner_read_at from companion_private.feedback f where f.owner_id = p_owner),
    (select o.created_at from public.owners o where o.id = p_owner))
$function$
;
-- called by: nobody but other functions
