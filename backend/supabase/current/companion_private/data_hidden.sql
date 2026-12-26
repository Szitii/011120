CREATE OR REPLACE FUNCTION companion_private.data_hidden(p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.data_level() = 'NONE' and exists(select 1 from public.owners o where o.id = p_owner and o.status = 'DELETED')
$function$
;
-- called by: nobody but other functions
