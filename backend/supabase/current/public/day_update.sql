CREATE OR REPLACE FUNCTION public.day_update(p_companion uuid, p_day uuid, p_title text, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); v_title text := btrim(p_title); d companion_private.companion_days%rowtype;
begin
  if (p_title is null and p_date is null) or v_title !~ '\S' or char_length(v_title) > 20
    or p_date < date '1900-01-01' or p_date > companion_private.home_today(c) + 3650 then
    raise exception using errcode='22023', message='invalid day';
  end if;
  update companion_private.companion_days set title = coalesce(v_title, title), day = coalesce(p_date, day)
    where id = p_day and companion_id = c and kind = 'CUSTOM' returning * into d;
  if not found then raise exception using errcode='P0001', message='day not found'; end if;
  return companion_private.day_json(d);
end $function$
;
-- called by: companion_api
