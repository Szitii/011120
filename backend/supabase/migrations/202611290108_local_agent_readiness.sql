begin;

alter table companion_private.agent_keys add column last_chat_ready_at timestamptz;

create or replace function companion_private.agent_key_json(k companion_private.agent_keys)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', k.id, 'companionId', k.companion_id, 'name', k.name, 'scopes', to_jsonb(k.scopes),
    'createdAt', k.created_at, 'expiresAt', k.expires_at, 'lastUsedAt', k.last_used_at,
    'lastChatReadyAt', case when k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then k.last_chat_ready_at end,
    'active', k.revoked_at is null and k.expires_at > now(), 'revoked', k.revoked_at is not null)
$$;

create function public.local_agent_chat_ready(p_key uuid)
returns void language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype;
begin
  k := companion_private.local_agent_key(p_key,'CHAT_RECEIVE');
  if not k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    raise exception using errcode='42501', message='local agent chat permissions unavailable';
  end if;
  update companion_private.agent_keys set last_chat_ready_at = now() where id = k.id;
end $$;

-- Starting a new private-chat grant requires a fresh check-in.
create function companion_private.reset_local_agent_readiness()
returns trigger language plpgsql set search_path='' as $$
begin
  if not new.scopes @> array['CHAT_RECEIVE','CHAT_REPLY'] then
    new.last_chat_ready_at := null;
  end if;
  return new;
end $$;
create trigger reset_local_agent_readiness before update of scopes on companion_private.agent_keys
  for each row execute function companion_private.reset_local_agent_readiness();

revoke all on function public.local_agent_chat_ready(uuid) from public, anon, authenticated;
grant execute on function public.local_agent_chat_ready(uuid) to companion_api;
insert into companion_private.schema_migrations(name) values ('202611290108_local_agent_readiness');
commit;
