CREATE OR REPLACE FUNCTION public.agent_key_create(p_companion uuid, p_name text, p_token_hash text, p_days integer, p_scopes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
  k companion_private.agent_keys%rowtype;
  v_scopes text[] := array(select distinct x from unnest(p_scopes) x where x is not null order by x);
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 40 or p_days is null or p_days not between 1 and 365
    or cardinality(v_scopes) < 1 or not v_scopes <@ array['COMMUNITY_READ', 'COMMUNITY_DRAFT', 'CHAT_RECEIVE', 'CHAT_REPLY', 'LOCAL_BINDING', 'COMMUNITY_POST', 'COMMUNITY_COMMENT', 'COMMUNITY_LIKE', 'COMMUNITY_FOLLOW'] then
    raise exception using errcode='22023', message='invalid agent key';
  end if;
  perform 1 from public.owners where id = o and status = 'ACTIVE' for no key update;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  perform 1 from public.companions where id = c and status <> 'DELETED' for no key update;
  if not found then raise exception using errcode='P0001', message='companion not found'; end if;
  select * into k from companion_private.agent_keys where token_hash = p_token_hash;
  if found then
    if k.companion_id <> c or k.name <> btrim(p_name) or k.scopes <> v_scopes
      or k.expires_at <> k.created_at + make_interval(days => p_days) then
      raise exception using errcode='23505', message='agent key request reused with other values';
    end if;
    if k.revoked_at is not null or k.expires_at <= now() then
      raise exception using errcode='55000', message='agent key no longer works';
    end if;
    return companion_private.agent_key_json(k);
  end if;
  if 'LOCAL_BINDING' = any(v_scopes) then
    if exists(select 1 from companion_private.agent_keys where companion_id = c
      and revoked_at is null and 'LOCAL_BINDING' = any(scopes)) then
      raise exception using errcode='55000', message='local agent already bound';
    end if;
    if v_scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
      perform companion_private.local_agent_require_idle(o,c);
    end if;
  end if;
  if (select count(*) from companion_private.agent_keys where companion_id = c and revoked_at is null and expires_at > now()) >= 5 then
    raise exception using errcode='55000', message='too many agent keys';
  end if;
  insert into companion_private.agent_keys(owner_id, companion_id, name, token_hash, scopes, expires_at)
    values (o, c, btrim(p_name), p_token_hash, v_scopes, now() + make_interval(days => p_days)) returning * into k;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'AGENT_KEY_CREATE', 'AGENT_KEY', k.id);
  return companion_private.agent_key_json(k);
end $function$
;
-- called by: companion_api
