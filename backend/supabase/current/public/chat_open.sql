CREATE OR REPLACE FUNCTION public.chat_open(p_companions uuid[], p_title text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
end $function$
;
-- called by: companion_api
