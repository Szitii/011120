CREATE OR REPLACE FUNCTION public.divorce(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); d companion_private.companion_days%rowtype;
begin
  update companion_private.companion_days set ended_on = greatest(day, companion_private.home_today(c))
    where companion_id = c and kind = 'MARRIED' and ended_on is null returning * into d;
  if not found then raise exception using errcode='55000', message='not married'; end if;
  return companion_private.day_json(d);
end $function$
;
-- called by: companion_api
