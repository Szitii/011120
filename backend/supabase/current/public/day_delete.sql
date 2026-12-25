CREATE OR REPLACE FUNCTION public.day_delete(p_companion uuid, p_day uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  delete from companion_private.companion_days where id = p_day and companion_id = c and kind = 'CUSTOM';
  if not found then raise exception using errcode='P0001', message='day not found'; end if;
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
