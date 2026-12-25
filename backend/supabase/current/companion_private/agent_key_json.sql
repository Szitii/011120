CREATE OR REPLACE FUNCTION companion_private.agent_key_json(k companion_private.agent_keys)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  select jsonb_build_object('id', k.id, 'companionId', k.companion_id, 'name', k.name, 'scopes', to_jsonb(k.scopes),
    'createdAt', k.created_at, 'expiresAt', k.expires_at, 'lastUsedAt', k.last_used_at,
    'lastChatReadyAt', case when k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then k.last_chat_ready_at end,
    'active', k.revoked_at is null and k.expires_at > now(), 'revoked', k.revoked_at is not null)
$function$
;
-- called by: nobody but other functions
