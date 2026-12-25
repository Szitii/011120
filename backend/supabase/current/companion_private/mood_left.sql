CREATE OR REPLACE FUNCTION companion_private.mood_left(p_mood text, p_strength integer, p_since timestamp with time zone)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select p_strength - floor(greatest(0, extract(epoch from now() - p_since))
    / case when p_mood in ('开心', '兴奋', '害羞') then 14400 else 7200 end)::integer
$function$
;
-- called by: nobody but other functions
