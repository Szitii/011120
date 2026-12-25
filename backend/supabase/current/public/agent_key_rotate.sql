CREATE OR REPLACE FUNCTION public.agent_key_rotate(p_companion uuid, p_key uuid, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); k companion_private.agent_keys%rowtype;
begin
  perform 1 from public.owners where id = companion_private.chat_owner() for no key update;
  perform 1 from public.companions where id = c for no key update;
  select * into k from companion_private.agent_keys where id = p_key and companion_id = c
    and revoked_at is null and 'LOCAL_BINDING' = any(scopes) for update;
  if not found then raise exception using errcode='P0001', message='binding not found'; end if;
  -- Reuse revocation, including invalidation of any outstanding leases.
  perform public.agent_key_revoke(c,k.id);
  return public.agent_key_create(c,k.name,p_token_hash,30,k.scopes);
end $function$
;
-- called by: companion_api
