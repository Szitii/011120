CREATE OR REPLACE FUNCTION public.companion_import_refused(p_parser text, p_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform companion_private.chat_owner();
  if p_code is null or p_code !~ '^[A-Z_]{1,60}$' or p_code in ('MADE', 'APPROVED') then
    raise exception using errcode='22023', message='invalid import refusal';
  end if;
  perform companion_private.import_count(p_parser, p_code);
end $function$
;
-- called by: companion_api
