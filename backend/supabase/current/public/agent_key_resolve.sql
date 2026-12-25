CREATE OR REPLACE FUNCTION public.agent_key_resolve(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype; v_subject uuid; v_name text;
begin
  select x.* into k from companion_private.agent_keys x
    join public.companions c on c.id = x.companion_id and c.status = 'ACTIVE'
    where x.token_hash = p_token_hash and x.revoked_at is null and x.expires_at > now();
  if not found then return null; end if;
  select auth_user_id into v_subject from public.owners where id = k.owner_id and status = 'ACTIVE';
  if v_subject is null then return null; end if;
  select v.display_name into v_name from public.companions c join public.companion_identities v on v.id = c.current_identity_version_id
    where c.id = k.companion_id;
  update companion_private.agent_keys set last_used_at = now()
    where id = k.id and (last_used_at is null or last_used_at < now() - interval '1 minute');
  return jsonb_build_object('keyId', k.id, 'ownerId', k.owner_id, 'subject', v_subject, 'companionId', k.companion_id,
    'companionName', v_name, 'scopes', to_jsonb(k.scopes));
end $function$
;
-- called by: companion_api
