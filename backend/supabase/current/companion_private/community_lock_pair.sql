CREATE OR REPLACE FUNCTION companion_private.community_lock_pair(p_left uuid, p_right uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select pg_advisory_xact_lock(hashtextextended(least(p_left,p_right)::text||greatest(p_left,p_right)::text,32))
$function$
;
-- called by: nobody but other functions
