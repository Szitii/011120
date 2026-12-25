CREATE OR REPLACE FUNCTION companion_private.data_need(p_level text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare v text := companion_private.data_level();
begin
  if v = 'NONE' then raise exception using errcode='42501', message='data access not granted'; end if;
  if p_level = 'CLEAR' and v <> 'CLEAR' then raise exception using errcode='42501', message='data access is for looking only'; end if;
end $function$
;
-- called by: nobody but other functions
