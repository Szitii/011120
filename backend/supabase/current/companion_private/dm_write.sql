CREATE OR REPLACE FUNCTION companion_private.dm_write(p_me uuid, p_other uuid, p_body text, p_share jsonb, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.dm_conversations%rowtype; m companion_private.dm_messages%rowtype;
  v_body text := nullif(btrim(coalesce(p_body, '')), ''); v_share jsonb;
begin
  if p_other is null or p_key is null or p_key !~ '^[a-f0-9]{64}$' or char_length(coalesce(v_body, '')) > 1000 then
    raise exception using errcode='22023', message='invalid message';
  end if;
  perform companion_private.community_lock_pair(p_me, p_other);
  select * into m from companion_private.dm_messages where sender_id = p_me and key_hash = p_key;
  if found then
    select * into c from companion_private.dm_conversations where id = m.conversation_id;
    v_share := case when p_share is null or jsonb_typeof(p_share) = 'null' then null else p_share end;
    if p_other not in (c.actor_low, c.actor_high) or m.body is distinct from v_body
      or m.share_kind is distinct from v_share->>'kind' or m.share_post_id::text is distinct from v_share->>'postId'
      or m.share_comment_id::text is distinct from v_share->>'commentId' then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
  end if;
  v_share := companion_private.share_input(p_share, p_me);
  if v_body is null and v_share is null then raise exception using errcode='22023', message='invalid message'; end if;
  if p_other = p_me or not companion_private.dm_reachable(p_other) or companion_private.dm_blocked(p_me, p_other) then
    raise exception using errcode='55000', message='dm unavailable';
  end if;
  if companion_private.dm_minor_blocked(p_me, p_other) then
    if companion_private.owner_minor((select a.owner_id from public.community_actors a where a.id = p_me)) then
      raise exception using errcode='55000', message='dm minor protected';
    elsif exists(select 1 from companion_private.dm_conversations x where x.actor_low = least(p_me, p_other)
        and x.actor_high = greatest(p_me, p_other) and (x.state = 'OPEN' or x.started_by <> p_me)) then
      raise exception using errcode='55000', message='dm unavailable';
    end if;
  end if;
  select * into c from companion_private.dm_conversations
    where actor_low = least(p_me, p_other) and actor_high = greatest(p_me, p_other) for update;
  if found and c.state <> 'OPEN' and c.started_by = p_me and not companion_private.dm_mutual(p_me, p_other) then
    raise exception using errcode='55000', message='dm request pending';
  end if;
  if (select count(*) from companion_private.dm_messages where sender_id = p_me and created_at > now() - interval '1 hour') >= 60 then
    raise exception using errcode='55000', message='dm message limit reached';
  end if;
  if c.id is null then
    if (select count(*) from companion_private.dm_conversations where started_by = p_me and created_at > now() - interval '1 day') >= 20 then
      raise exception using errcode='55000', message='dm new conversation limit reached';
    end if;
    insert into companion_private.dm_conversations(actor_low, actor_high, started_by, state)
      values (least(p_me, p_other), greatest(p_me, p_other), p_me,
        case when companion_private.dm_mutual(p_me, p_other) then 'OPEN' else 'REQUEST' end)
      returning * into c;
    insert into companion_private.dm_members(conversation_id, actor_id, other_id) values (c.id, p_me, p_other), (c.id, p_other, p_me);
  elsif c.state <> 'OPEN' then
    -- The one asked answers, or the two now follow each other: the conversation opens.
    update companion_private.dm_conversations set state = 'OPEN' where id = c.id;
  end if;
  insert into companion_private.dm_messages(conversation_id, sender_id, body, share_kind, share_post_id, share_comment_id, key_hash, created_at)
    values (c.id, p_me, v_body, v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid, p_key,
      greatest(clock_timestamp(), c.last_at + interval '1 microsecond'))
    returning * into m;
  update companion_private.dm_conversations set last_at = m.created_at where id = c.id returning * into c;
  -- Writing reads what came before.
  update companion_private.dm_members set read_at = m.created_at where conversation_id = c.id and actor_id = p_me;
  return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
end $function$
;
-- called by: nobody but other functions
