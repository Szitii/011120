CREATE OR REPLACE FUNCTION public.marry(p_companion uuid, p_day date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); d companion_private.companion_days%rowtype;
begin
  if p_day is null or p_day < date '1900-01-01' or p_day > companion_private.home_today(c) then
    raise exception using errcode='22023', message='invalid day';
  end if;
  select * into d from companion_private.companion_days where companion_id = c and kind = 'MARRIED' and ended_on is null;
  if found then
    if d.day <> p_day then raise exception using errcode='55000', message='already married'; end if;
    return companion_private.day_json(d);
  end if;
  if exists(select 1 from companion_private.companion_days where companion_id = c and kind = 'MARRIED' and ended_on > p_day) then
    raise exception using errcode='22023', message='invalid day';
  end if;
  if (select count(*) from companion_private.companion_days where companion_id = c and kind = 'MARRIED') >= 20 then
    raise exception using errcode='55000', message='day limit reached';
  end if;
  insert into companion_private.companion_days(companion_id, kind, day) values (c, 'MARRIED', p_day) returning * into d;
  return companion_private.day_json(d);
end $function$
;
-- called by: companion_api
