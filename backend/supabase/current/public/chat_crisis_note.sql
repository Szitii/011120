CREATE OR REPLACE FUNCTION public.chat_crisis_note(p_chat uuid, p_message uuid, p_level text, p_category text, p_notice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype; f uuid; e uuid; v_notify boolean := false; v_queued boolean := false;
begin
  if p_level is null or p_level not in ('HIGH', 'CONCERN') or p_category is null
      or p_category not in ('SUICIDE', 'SELF_HARM', 'METHOD', 'HOPELESS') then
    raise exception using errcode='22023', message='invalid crisis note';
  end if;
  select * into c from companion_private.chats where id = p_chat and owner_id = o;
  if not found or not exists(select 1 from companion_private.chat_messages m
      where m.id = p_message and m.chat_id = c.id and m.companion_id is null) then
    raise exception using errcode='P0001', message='message not found';
  end if;
  -- One at a time per Owner, so two sends cannot both send the notice.
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  if exists(select 1 from companion_private.crisis_events where message_id = p_message) then
    return jsonb_build_object('recorded', false, 'notified', false);
  end if;
  v_notify := p_level = 'HIGH' and nullif(btrim(coalesce(p_notice, '')), '') is not null
    and not exists(select 1 from companion_private.crisis_events x where x.owner_id = o and x.notified and x.created_at > now() - interval '24 hours');
  insert into companion_private.crisis_events(owner_id, chat_id, message_id, companion_id, level, category, notified)
    values (o, c.id, p_message, c.direct_companion_id, p_level, p_category, v_notify) returning id into e;
  if v_notify then
    insert into companion_private.feedback_messages(feedback_id, author, operator, body)
      values (f, 'NOTICE', 'system', companion_private.feedback_body(p_notice));
    update companion_private.feedback set updated_at = now() where id = f;
  end if;
  if p_level = 'HIGH' and c.direct_companion_id is null then
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, created_at, typing_at)
      select c.id, mm.companion_id, 'PENDING', 'OWNER', false, m.created_at, now() + companion_private.chat_seconds(1 + 2 * random())
      from companion_private.chat_messages m join companion_private.chat_members mm on mm.chat_id = m.chat_id
      where m.id = p_message and m.status = 'SENT' and companion_private.chat_companion_ok(o, mm.companion_id)
        and not exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.reply_to = 'OWNER' and x.created_at >= m.created_at)
      order by mm.position limit 1;
    v_queued := found;
  end if;
  return jsonb_build_object('recorded', true, 'notified', v_notify, 'queued', v_queued);
end $function$
;
-- called by: companion_api
