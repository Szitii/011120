CREATE OR REPLACE FUNCTION public.anniversary_save(p_companion uuid, p_start date, p_time_zone text, p_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.anniversaries%rowtype; o uuid := companion_private.chat_owner();
begin
  if p_time_zone is null or not exists(select 1 from pg_catalog.pg_timezone_names where name = p_time_zone)
    or p_start < date '1900-01-01' or p_start > (now() at time zone p_time_zone)::date then
    raise exception using errcode='22023', message='invalid anniversary';
  end if;
  s := companion_private.anniversary_for(p_companion);
  update companion_private.anniversaries set start_date = p_start, time_zone = p_time_zone, revision = revision + 1, updated_at = now()
  where companion_id = s.companion_id and revision = p_revision returning * into s;
  if not found then raise exception using errcode='23505', message='anniversary revision conflict'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, s.companion_id, 'OWNER', o, 'ANNIVERSARY_UPDATE', 'COMPANION', s.companion_id);
  return companion_private.anniversary_json(s);
end $function$
;
-- called by: companion_api
