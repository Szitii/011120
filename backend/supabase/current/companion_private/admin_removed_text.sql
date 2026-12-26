CREATE OR REPLACE FUNCTION companion_private.admin_removed_text()
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$ select '[已被管理员移除]' $function$
;
-- called by: nobody but other functions
