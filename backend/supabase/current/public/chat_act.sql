CREATE OR REPLACE FUNCTION public.chat_act(p_companion uuid, p_action text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
begin
  if p_action is null or p_action not in ('WAVE', 'PAT_HEAD', 'HUG', 'CUDDLE') then
    raise exception using errcode='22023', message='invalid action';
  end if;
  -- Checks the Companion and the key, and creates the one-to-one chat on first use.
  perform public.chat_open(array[p_companion], null, p_key);
  c := companion_private.chat_for((select id from companion_private.chats where direct_companion_id = p_companion));
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if found then
    if m.action is distinct from p_action then raise exception using errcode='23505', message='idempotency conflict'; end if;
    return jsonb_build_object('chatId', c.id, 'message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
  end if;
  if (select count(*) from companion_private.chat_messages x join companion_private.chats y on y.id = x.chat_id
      where y.owner_id = c.owner_id and x.companion_id is null and x.created_at > now() - interval '1 hour') >= 300 then
    raise exception using errcode='55000', message='chat message limit reached';
  end if;
  -- The first action of a burst: one turn the Companion may use to answer, or let go.
  if not exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING')
    and not exists(select 1 from companion_private.chat_messages where chat_id = c.id and action is not null
      and companion_id is null and created_at > now() - interval '3 minutes') then
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
      values (c.id, p_companion, 'PENDING', 'OWNER', true);
  end if;
  -- Added after the check above, so the 3-minute rule only looks at earlier actions.
  insert into companion_private.chat_messages(chat_id, action, status, key_hash, shown_at)
    values (c.id, p_action, 'SENT', p_key, now()) returning * into m;
  update companion_private.chats set active_at = now() where id = c.id returning * into c;
  return jsonb_build_object('chatId', c.id, 'message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
end $function$
;
-- called by: companion_api
