CREATE OR REPLACE FUNCTION companion_private.diary_interval(p_frequency text)
 RETURNS interval
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case p_frequency when 'RARE' then interval '72 hours' when 'OFTEN' then interval '6 hours' else interval '20 hours' end
$function$
;
-- called by: nobody but other functions
