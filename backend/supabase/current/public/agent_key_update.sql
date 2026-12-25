CREATE OR REPLACE FUNCTION public.agent_key_update(p_companion uuid, p_key uuid, p_scopes text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); k companion_private.agent_keys%rowtype;
  v_scopes text[] := array(select distinct x from unnest(p_scopes) x where x is not null order by x);
begin
  select * into k from companion_private.agent_keys where id = p_key and companion_id = c
    and revoked_at is null and 'LOCAL_BINDING' = any(scopes) for update;
  if not found then raise exception using errcode='P0001', message='binding not found'; end if;
  if not 'LOCAL_BINDING' = any(v_scopes) or not v_scopes <@ array['LOCAL_BINDING','CHAT_RECEIVE','CHAT_REPLY',
      'COMMUNITY_READ','COMMUNITY_DRAFT','COMMUNITY_POST','COMMUNITY_COMMENT','COMMUNITY_LIKE','COMMUNITY_FOLLOW'] then
    raise exception using errcode='22023', message='invalid binding scopes';
  end if;
  if v_scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] and not k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    perform companion_private.local_agent_require_idle(k.owner_id,c);
  end if;
  update companion_private.agent_keys set scopes = v_scopes where id = k.id returning * into k;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (k.owner_id,c,'OWNER',k.owner_id,'AGENT_KEY_UPDATE','AGENT_KEY',k.id);
  return companion_private.agent_key_json(k);
end $function$
;
-- called by: companion_api
