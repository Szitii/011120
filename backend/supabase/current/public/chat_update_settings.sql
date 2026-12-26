CREATE OR REPLACE FUNCTION public.chat_update_settings(p_companion uuid, p_group_activity text, p_companion_interaction text, p_model text, p_voice text, p_revision integer, p_owner_title text DEFAULT NULL::text, p_auto_memory text DEFAULT NULL::text, p_proactive text DEFAULT NULL::text, p_reply_rules jsonb DEFAULT NULL::jsonb, p_own_key_life boolean DEFAULT NULL::boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.chat_settings%rowtype; o uuid := companion_private.chat_owner();
  a companion_private.memory_notes%rowtype; v_was text;
begin
  -- Its notes before its settings, the order memory_auto_begin takes them in.
  if p_auto_memory is not null then a := companion_private.memory_notes_for(p_companion); end if;
  s := companion_private.chat_settings_for(p_companion);
  v_was := s.auto_memory;
  update companion_private.chat_settings set group_activity = p_group_activity,
    companion_interaction = p_companion_interaction, model = p_model, voice = p_voice,
    owner_title = case when p_owner_title is null then owner_title else nullif(btrim(p_owner_title), '') end,
    auto_memory = coalesce(p_auto_memory, auto_memory), proactive = coalesce(p_proactive, proactive),
    reply_rules = coalesce(p_reply_rules, reply_rules), own_key_life = coalesce(p_own_key_life, own_key_life),
    revision = revision + 1
  where companion_id = s.companion_id and revision = p_revision returning * into s;
  if not found then raise exception using errcode='23505', message='chat settings revision conflict'; end if;
  if v_was = 'OFF' and s.auto_memory <> 'OFF' then
    update companion_private.memory_notes set covers_until = greatest(covers_until, now()) where companion_id = s.companion_id;
  elsif s.auto_memory = 'OFF' and a.claim_id is not null then
    perform companion_private.chat_abandon_compute(o, a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, pending_until = null, compute_tx = null
      where companion_id = s.companion_id;
  end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, s.companion_id, 'OWNER', o, 'CHAT_UPDATE_SETTINGS', 'COMPANION', s.companion_id);
  return companion_private.chat_settings_json(s);
end $function$
;
-- called by: companion_api
