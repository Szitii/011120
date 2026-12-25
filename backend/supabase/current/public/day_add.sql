CREATE OR REPLACE FUNCTION public.day_add(p_companion uuid, p_title text, p_day date, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); v_title text := btrim(p_title); d companion_private.companion_days%rowtype;
begin
  if v_title is null or v_title !~ '\S' or char_length(v_title) > 20 or p_day is null or p_day < date '1900-01-01'
    or p_day > companion_private.home_today(c) + 3650 or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023', message='invalid day';
  end if;
  select * into d from companion_private.companion_days where companion_id = c and key_hash = p_key;
  if found then
    if d.title is distinct from v_title or d.day <> p_day then raise exception using errcode='23505', message='idempotency conflict'; end if;
    return companion_private.day_json(d);
  end if;
  if (select count(*) from companion_private.companion_days where companion_id = c and kind = 'CUSTOM') >= 20 then
    raise exception using errcode='55000', message='day limit reached';
  end if;
  insert into companion_private.companion_days(companion_id, kind, title, day, key_hash) values (c, 'CUSTOM', v_title, p_day, p_key) returning * into d;
  return companion_private.day_json(d);
end $function$
;
-- called by: companion_api
