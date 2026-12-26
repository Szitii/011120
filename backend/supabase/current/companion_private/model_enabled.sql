CREATE OR REPLACE FUNCTION companion_private.model_enabled(p_provider text, p_model text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not exists(select 1 from companion_private.model_switches s where not s.enabled
    and (s.scope = 'ALL' or (s.scope = 'PROVIDER' and s.key = p_provider) or (s.scope = 'MODEL' and s.key = p_provider || '/' || p_model)))
$function$
;
-- called by: nobody but other functions
