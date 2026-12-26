CREATE OR REPLACE FUNCTION companion_private.chat_interaction_limit(p_level text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case p_level when 'NONE' then 0 when 'RARE' then 1 when 'LIVELY' then 4 else 2 end
$function$
;
-- called by: nobody but other functions
