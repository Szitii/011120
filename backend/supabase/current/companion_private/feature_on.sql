CREATE OR REPLACE FUNCTION companion_private.feature_on(p_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 10
 SET search_path TO ''
AS $function$
begin
  return (select coalesce((select enabled from companion_private.feature_switches where key = p_key), false));
end $function$
;
-- called by: nobody but other functions
