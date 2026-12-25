begin;

-- ---------------------------------------------------------------------------
-- 1. Who may call what
-- ---------------------------------------------------------------------------

-- Every function in public is the API server's to call (it runs as companion_api, 0036). A signed-in user's own
-- role keeps exactly the ones the Storage policies ask on its behalf.
do $$
declare f regprocedure;
begin
  for f in select p.oid from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and pg_has_role(p.proowner, 'USAGE') and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      and not exists(select 1 from pg_depend d where d.classid = 'pg_policy'::regclass and d.refclassid = 'pg_proc'::regclass and d.refobjid = p.oid)
      and not exists(select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('grant execute on function %s to companion_api', f);
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
-- Nothing reads a table as the signed-in user: the server asks the functions.
revoke select on all tables in schema public from authenticated;

-- Seven tables from before the others were closed the same way. No role but their owner has any right on them.
do $$
declare t regclass;
begin
  for t in select c.oid from pg_class c where c.relnamespace = 'companion_private'::regnamespace and c.relkind in ('r', 'p') and not c.relrowsecurity
  loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Saving while the Companion or the account is being deleted
-- ---------------------------------------------------------------------------

-- As in 0048, but it waits for a deletion that is under way (the Owner first, then the Companion, the order
-- companion_delete takes them in) and then finds nothing to save a key for.
create or replace function public.connection_save(p_companion uuid, p_kind text, p_provider text, p_base_url text, p_model text,
  p_name text, p_secret text, p_hint text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c uuid;
begin
  perform 1 from public.owners where id = o and status = 'ACTIVE' for no key update;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  c := companion_private.locked_companion(p_companion);
  insert into companion_private.companion_connections as x
    (companion_id, kind, provider, base_url, model, name, secret, secret_hint, consented_at, updated_at)
  values (c, p_kind, p_provider, p_base_url, p_model, p_name, p_secret, p_hint, now(), now())
  on conflict (companion_id) do update set kind = excluded.kind, provider = excluded.provider, base_url = excluded.base_url,
    model = excluded.model, name = excluded.name, secret = excluded.secret, secret_hint = excluded.secret_hint,
    consented_at = excluded.consented_at, updated_at = excluded.updated_at;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'CONNECTION_SAVE_' || p_kind, 'COMPANION', c);
  return companion_private.connection_json(c);
end $$;

-- As in 0147, with the same wait, and "for no key update" on the companion: it waits for the chat (local_agent_require_idle),
-- and whoever holds that may just be storing a message, whose foreign key needs the companion's row.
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
end $$;

-- As in 0107, with the same locks, the Owner first (companion_delete): revoking the old key waits for the chat too (local_agent_revoke).
create or replace function public.agent_key_rotate(p_companion uuid, p_key uuid, p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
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
end $$;

-- As in 0040, with the same wait before a new chat is made. One that is there already is answered without it.
create or replace function public.chat_open(p_companions uuid[], p_title text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype;
  -- A plain list starting at 1, whatever bounds or dimensions a direct RPC caller sent.
  v_companions uuid[] := array(select unnest(p_companions));
  n integer := cardinality(v_companions); v_title text := nullif(btrim(p_title), '');
begin
  if n < 1 or n > 8 or (select count(distinct x) from unnest(v_companions) x where x is not null) <> n
    or (n = 1 and v_title is not null) or char_length(v_title) > 40 or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023', message='invalid chat';
  end if;
  if exists(select 1 from unnest(v_companions) x where not companion_private.chat_companion_ok(o, x)) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  if n = 1 then
    select * into c from companion_private.chats where direct_companion_id = v_companions[1];
    if found then return companion_private.chat_json(c); end if;
  end if;
  perform 1 from public.owners where id = o and status = 'ACTIVE' for no key update;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  if exists(select 1 from unnest(v_companions) x where not companion_private.chat_companion_ok(o, x)) then
    raise exception using errcode='P0001', message='companion not found';
  end if;
  if n = 1 then
    insert into companion_private.chats(owner_id, direct_companion_id) values (o, v_companions[1])
      on conflict (direct_companion_id) where direct_companion_id is not null do nothing returning * into c;
    if not found then
      select * into c from companion_private.chats where direct_companion_id = v_companions[1];
      return companion_private.chat_json(c);
    end if;
  else
    select * into c from companion_private.chats where owner_id = o and key_hash = p_key;
    if found then
      if c.title is distinct from v_title or array(select companion_id from companion_private.chat_members
          where chat_id = c.id order by position) <> v_companions then
        raise exception using errcode='23505', message='idempotency conflict';
      end if;
      return companion_private.chat_json(c);
    end if;
    if (select count(*) from companion_private.chats where owner_id = o and direct_companion_id is null) >= 50 then
      raise exception using errcode='55000', message='group chat limit reached';
    end if;
    insert into companion_private.chats(owner_id, title, key_hash) values (o, v_title, p_key) returning * into c;
  end if;
  insert into companion_private.chat_members(chat_id, companion_id, position)
    select c.id, x, i from unnest(v_companions) with ordinality as t(x, i);
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (o, 'OWNER', o, 'CHAT_CREATE', 'CHAT', c.id);
  return companion_private.chat_json(c);
end $$;

-- ---------------------------------------------------------------------------
-- 3. Functions nothing calls any more
-- ---------------------------------------------------------------------------

-- 0137's memory_auto_save took over from the first; report_page and feedback_page from the other two.
drop function public.memory_auto_finish(uuid, uuid, text[], uuid[], jsonb);
drop function companion_admin.reports(text);
drop function companion_admin.feedback(text);

insert into companion_private.schema_migrations(name) values ('202612250155_api_role_only');
commit;
