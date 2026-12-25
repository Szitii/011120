CREATE OR REPLACE FUNCTION public.chat_report(p_chat uuid, p_messages uuid[], p_reason text, p_details text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); r companion_private.chat_reports%rowtype; v_details text := btrim(coalesce(p_details, ''));
  v_ids uuid[] := array(select distinct m from unnest(coalesce(p_messages, '{}')) m where m is not null); v_messages jsonb;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' or p_reason is null or p_reason not in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER')
      or cardinality(v_ids) not between 1 and 20 or char_length(v_details) > 1000 then
    raise exception using errcode='22023', message='invalid chat report';
  end if;
  if not exists(select 1 from companion_private.chats where id = p_chat and owner_id = o) then
    raise exception using errcode='P0001', message='chat not found';
  end if;
  perform 1 from public.owners where id = o for no key update;
  select * into r from companion_private.chat_reports where owner_id = o and key_hash = p_key;
  if found then
    if r.chat_id is distinct from p_chat or r.reason <> p_reason or r.details <> v_details
        or (select array_agg(x->>'id' order by x->>'id') from jsonb_array_elements(r.messages) x)
          <> (select array_agg(m::text order by m::text) from unnest(v_ids) m) then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('id', r.id, 'status', r.status, 'createdAt', r.created_at);
  end if;
  if (select count(*) from companion_private.chat_reports where owner_id = o and created_at > now() - interval '1 day') >= 20 then
    raise exception using errcode='55000', message='too many chat reports today';
  end if;
  select jsonb_agg(jsonb_build_object('id', m.id, 'companionId', m.companion_id,
      'author', case when m.companion_id is null then 'OWNER' else coalesce(i.display_name, '家机') end,
      'body', m.body, 'createdAt', m.created_at) order by m.created_at, m.id)
    into v_messages
    from companion_private.chat_messages m
    left join public.companions c on c.id = m.companion_id
    left join public.companion_identities i on i.id = c.current_identity_version_id
    where m.chat_id = p_chat and m.id = any(v_ids) and m.status = 'SENT';
  if coalesce(jsonb_array_length(v_messages), 0) <> cardinality(v_ids) then
    raise exception using errcode='P0001', message='message not found';
  end if;
  insert into companion_private.chat_reports(owner_id, chat_id, reason, details, messages, connections, key_hash)
    values (o, p_chat, p_reason, v_details, v_messages,
      coalesce((select jsonb_object_agg(x.cid, coalesce(k.kind, 'PLATFORM'))
        from (select distinct (e->>'companionId')::uuid as cid from jsonb_array_elements(v_messages) e where e->>'companionId' is not null) x
        left join companion_private.companion_connections k on k.companion_id = x.cid), '{}'),
      p_key)
    returning * into r;
  return jsonb_build_object('id', r.id, 'status', r.status, 'createdAt', r.created_at);
end $function$
;
-- called by: companion_api
