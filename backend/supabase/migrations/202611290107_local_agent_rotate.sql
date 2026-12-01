begin;

create function public.agent_key_rotate(p_companion uuid, p_key uuid, p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.owned_companion(p_companion); k companion_private.agent_keys%rowtype;
begin
  perform 1 from public.companions where id = c for update;
  select * into k from companion_private.agent_keys where id = p_key and companion_id = c
    and revoked_at is null and 'LOCAL_BINDING' = any(scopes) for update;
  if not found then raise exception using errcode='P0001', message='binding not found'; end if;
  -- Reuse revocation, including invalidation of any outstanding leases.
  perform public.agent_key_revoke(c,k.id);
  return public.agent_key_create(c,k.name,p_token_hash,30,k.scopes);
end $$;

revoke all on function public.agent_key_rotate(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.agent_key_rotate(uuid,uuid,text) to companion_api;
insert into companion_private.schema_migrations(name) values ('202611290107_local_agent_rotate');
commit;
