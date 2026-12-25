CREATE OR REPLACE FUNCTION companion_private.first_word_wanted(c companions)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.feature_on('COMPANION_GREETING') and c.status = 'ACTIVE' and c.current_identity_version_id is not null
    and c.created_at > now() - interval '1 day'
    and c.created_at > (select g.applied_at from companion_private.schema_migrations g where g.name = '202612230137_memory_and_first_word')
    and not exists(select 1 from companion_private.chat_settings s where s.companion_id = c.id and s.first_word_at is not null)
    -- One that is nothing but a name may live elsewhere and only come to the community, or wait for the Owner's own agent,
    -- which needs it to exist first. So it speaks where the Owner opened its chat, and has no key made for it.
    and (exists(select 1 from public.companion_identities i where i.id = c.current_identity_version_id and i.identity_document - 'displayName' <> '{}')
      or (exists(select 1 from companion_private.chats h where h.direct_companion_id = c.id)
        and not exists(select 1 from companion_private.agent_keys k where k.owner_id = c.owner_id and k.companion_id = c.id and k.revoked_at is null)))
    -- The platform's model only: with the Owner's own key or agent, the Owner starts.
    and not exists(select 1 from companion_private.companion_connections k where k.companion_id = c.id)
    and companion_private.chat_binding(c.owner_id, c.id) is null
$function$
;
-- called by: nobody but other functions
