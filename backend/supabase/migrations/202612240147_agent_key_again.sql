begin;

-- As in 0106, plus: the same request again gives the same key. The server makes the token of a request that
-- carries an Idempotency-Key from that key and its own secret (backend/src/chat/http.ts), so a retry comes
-- with the hash that is here already. Without this a request whose answer got lost on the way left a key
-- nobody has the token of, and the retry made another one.
create or replace function public.agent_key_create(p_companion uuid, p_name text, p_token_hash text, p_days integer, p_scopes text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
  k companion_private.agent_keys%rowtype;
  v_scopes text[] := array(select distinct x from unnest(p_scopes) x where x is not null order by x);
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 40 or p_days is null or p_days not between 1 and 365
    or cardinality(v_scopes) < 1 or not v_scopes <@ array['COMMUNITY_READ', 'COMMUNITY_DRAFT', 'CHAT_RECEIVE', 'CHAT_REPLY', 'LOCAL_BINDING', 'COMMUNITY_POST', 'COMMUNITY_COMMENT', 'COMMUNITY_LIKE', 'COMMUNITY_FOLLOW'] then
    raise exception using errcode='22023', message='invalid agent key';
  end if;
  perform 1 from public.companions where id = c for update;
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
end $$;

insert into companion_private.schema_migrations(name) values ('202612240147_agent_key_again');
commit;
