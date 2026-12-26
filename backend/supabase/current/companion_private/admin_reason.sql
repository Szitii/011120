CREATE OR REPLACE FUNCTION companion_private.admin_reason(p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_reason is null or char_length(btrim(p_reason)) not between 1 and 500 then
    raise exception using errcode='22023', message='a reason of 1 to 500 characters is required';
  end if;
  return btrim(p_reason);
end $function$
;
-- called by: nobody but other functions
