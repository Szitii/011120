CREATE OR REPLACE FUNCTION public.agent_key_revoke(p_companion uuid, p_key uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
  k companion_private.agent_keys%rowtype;
begin
  update companion_private.agent_keys set revoked_at = coalesce(revoked_at, now())
    where id = p_key and companion_id = c returning * into k;
  if not found then raise exception using errcode='P0001', message='agent key not found'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'AGENT_KEY_REVOKE', 'AGENT_KEY', k.id);
  return companion_private.agent_key_json(k);
end $function$
;
-- called by: companion_api
