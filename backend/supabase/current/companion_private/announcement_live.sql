CREATE OR REPLACE FUNCTION companion_private.announcement_live(a companion_private.announcements)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select a.withdrawn_at is null and (a.ends_at is null or a.ends_at > now())
$function$
;
-- called by: nobody but other functions
