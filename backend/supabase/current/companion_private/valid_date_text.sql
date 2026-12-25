CREATE OR REPLACE FUNCTION companion_private.valid_date_text(p text)
 RETURNS boolean
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  return p ~ '^\d{4}-\d{2}-\d{2}$' and to_char(p::date, 'YYYY-MM-DD') = p;
exception when others then
  return false;
end $function$
;
-- called by: nobody but other functions
