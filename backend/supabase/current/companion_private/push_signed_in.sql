CREATE OR REPLACE FUNCTION companion_private.push_signed_in(p_session uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_session is null or exists(select 1 from auth.sessions s where s.id = p_session)
$function$
;
-- called by: nobody but other functions
