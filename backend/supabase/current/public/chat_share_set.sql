CREATE OR REPLACE FUNCTION public.chat_share_set(p_reply uuid, p_post uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m companion_private.chat_messages%rowtype; c companion_private.chats%rowtype; v_first uuid;
begin
  select * into m from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = m.chat_id and owner_id = companion_private.chat_owner() for update;
  if not found or p_post is null or m.companion_id is null or c.direct_companion_id is null
    or not companion_private.feature_on('COMPANION_SHARE') then
    return jsonb_build_object('saved', false);
  end if;
  select x.id into v_first from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
    and x.created_at = m.created_at and x.status = 'SENT' and x.body is not null and x.shown_at > now() - interval '10 minutes'
    and (x.id = m.id or x.reply_to = m.reply_to) order by x.part, x.id limit 1;
  if v_first is null
    or exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
      and x.created_at = m.created_at and x.share_kind is not null)
    or not companion_private.share_available('POST', p_post, null, companion_private.companion_actor(m.companion_id))
    or not companion_private.share_available('POST', p_post, null, companion_private.owner_human_actor(c.owner_id)) then
    return jsonb_build_object('saved', false);
  end if;
  update companion_private.chat_messages set share_kind = 'POST', share_post_id = p_post where id = v_first;
  return jsonb_build_object('saved', true);
end $function$
;
-- called by: companion_api
