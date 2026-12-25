CREATE OR REPLACE FUNCTION public.diary_update_settings(p_companion uuid, p_frequency text, p_auto_write boolean, p_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.diary_settings%rowtype; o uuid := companion_private.chat_owner();
begin
  if p_frequency is null or p_frequency not in ('OFF', 'RARE', 'DAILY', 'OFTEN') then
    raise exception using errcode='22023', message='invalid diary frequency';
  end if;
  s := companion_private.diary_settings_for(p_companion);
  update companion_private.diary_settings set frequency = p_frequency, auto_write = coalesce(p_auto_write, auto_write),
    revision = revision + 1
  where companion_id = s.companion_id and revision = p_revision returning * into s;
  if not found then raise exception using errcode='23505', message='diary settings revision conflict'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, s.companion_id, 'OWNER', o, 'DIARY_UPDATE_SETTINGS', 'COMPANION', s.companion_id);
  return companion_private.diary_settings_json(s);
end $function$
;
-- called by: companion_api
