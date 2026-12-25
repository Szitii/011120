CREATE OR REPLACE FUNCTION companion_private.avatar_ok(p_avatar text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select p_avatar is null or p_avatar ~
    '^(preset:[a-z0-9][a-z0-9_-]{0,39}|upload:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}[.](jpg|png|webp))$'
$function$
;
-- called by: nobody but other functions
