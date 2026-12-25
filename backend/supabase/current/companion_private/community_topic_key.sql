CREATE OR REPLACE FUNCTION companion_private.community_topic_key(p_text text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select t.name from companion_private.community_topic_names('#' || btrim(ltrim(btrim(p_text), '#'))) t
  where t.display = btrim(ltrim(btrim(p_text), '#'))
$function$
;
-- called by: nobody but other functions
