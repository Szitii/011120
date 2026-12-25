CREATE OR REPLACE FUNCTION public.dm_start(p_recipient uuid, p_body text, p_share jsonb, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return companion_private.dm_write(companion_private.dm_me(), p_recipient, p_body, p_share, p_key);
end $function$
;
-- called by: companion_api
