CREATE OR REPLACE FUNCTION public.agent_key_session(p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k jsonb := public.agent_key_resolve(p_token_hash);
begin
  if k is not null then
    -- The Owner's own rules are asked as the Owner; the setting ends with this transaction.
    perform set_config('request.jwt.claim.sub', k->>'subject', true);
    return k || jsonb_build_object('ageGate', public.owner_age_gate());
  end if;
  select jsonb_build_object('keyId', x.id, 'ownerId', x.owner_id, 'subject', o.auth_user_id, 'companionId', x.companion_id,
      'scopes', to_jsonb(x.scopes)) into k
    from companion_private.agent_keys x join public.owners o on o.id = x.owner_id and o.status = 'SUSPENDED'
    where x.token_hash = p_token_hash and x.revoked_at is null and x.expires_at > now();
  if not found then return null; end if;
  perform set_config('request.jwt.claim.sub', k->>'subject', true);
  return k || jsonb_build_object('standing', public.owner_standing());
end $function$
;
-- called by: companion_api

CREATE OR REPLACE FUNCTION public.agent_key_session(p_token_hash text, p_versions jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k jsonb := public.agent_key_session(p_token_hash);
begin
  -- That one leaves the Owner as the one asking until this transaction ends.
  if k is null or k ? 'standing' then return k; end if;
  return k || jsonb_build_object('legalGate', public.owner_legal_gate(p_versions));
end $function$
;
-- called by: companion_api
