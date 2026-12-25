CREATE OR REPLACE FUNCTION public.chat_recall(p_chat uuid, p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_paths text[] := '{}';
begin
  -- The Companion, then the chat: memory_auto_save locks the Companion, its notes and last the chat.
  perform 1 from public.companions where id = (select x.direct_companion_id from companion_private.chats x
    where x.id = p_chat and x.owner_id = companion_private.chat_owner()) for no key update;
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where id = p_message and chat_id = c.id and companion_id is null for update;
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  if m.status <> 'RECALLED' then
    if m.status <> 'SENT' or m.action is not null or m.shown_at <= now() - interval '24 hours' then
      raise exception using errcode='55000', message='message cannot be recalled';
    end if;
    -- Replies to it not written yet go (as chat_send lets Companions' follow-ups go). One that also answers other
    -- messages is written without it, from the start if it was being written.
    perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
      where x.chat_id = c.id and x.reply_to = 'OWNER' and x.status = 'PENDING' and m.created_at = any(coalesce(x.answers, array[x.created_at]))
        and x.compute_tx is not null;
    update companion_private.chat_messages set status = 'PASSED', optional = true, shown_at = now(), typing_at = null,
        claim_id = null, compute_tx = null
      where chat_id = c.id and reply_to = 'OWNER' and status = 'PENDING' and coalesce(answers, array[created_at]) = array[m.created_at];
    update companion_private.chat_messages set answers = array_remove(answers, m.created_at), claim_id = null, claimed_at = null,
        attempts = 0, compute_tx = null
      where chat_id = c.id and reply_to = 'OWNER' and status = 'PENDING' and m.created_at = any(answers);
    with gone as (delete from companion_private.chat_images where message_id = m.id returning object_name)
    select coalesce(array_agg(object_name), '{}') into v_paths from gone;
    delete from companion_private.chat_audio where message_id = m.id;
    update companion_private.chat_messages set status = 'RECALLED', body = null, mentions = '{}',
        share_kind = null, share_post_id = null, share_comment_id = null
      where id = m.id returning * into m;
    if c.direct_companion_id is not null then perform companion_private.summary_forget(c.direct_companion_id, m.shown_at); end if;
  end if;
  return jsonb_build_object('message', companion_private.chat_message_json(m), 'droppedImages', to_jsonb(v_paths))
    || companion_private.chat_progress(c);
end $function$
;
-- called by: companion_api
