CREATE OR REPLACE FUNCTION public.push_device_remove(p_installation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare n integer;
begin
  perform companion_private.chat_owner(); -- signed in at all
  if p_installation is null or p_installation !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception using errcode='22023', message='invalid push device';
  end if;
  delete from companion_private.push_devices where installation_id = p_installation;
  get diagnostics n = row_count;
  return jsonb_build_object('removed', n > 0);
end $function$
;
-- called by: companion_api
