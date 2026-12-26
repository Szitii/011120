CREATE OR REPLACE FUNCTION companion_private.feedback_body(p_body text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
begin
  if p_body is null or btrim(p_body) !~ '\S' or char_length(btrim(p_body)) > 2000 then
    raise exception using errcode='22023', message='invalid feedback';
  end if;
  return btrim(p_body);
end $function$
;
-- called by: nobody but other functions
