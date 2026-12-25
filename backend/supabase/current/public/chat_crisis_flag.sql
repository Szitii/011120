CREATE OR REPLACE FUNCTION public.chat_crisis_flag(p_reply uuid, p_level text, p_notice text, p_said timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m companion_private.chat_messages%rowtype; v_message uuid;
begin
  select h.* into m from companion_private.chat_messages h join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  select h.id into v_message from companion_private.chat_messages h
    where h.chat_id = m.chat_id and h.companion_id is null and h.status = 'SENT' and h.body is not null and h.created_at <= m.created_at
    order by h.shown_at is not distinct from p_said desc, h.shown_at desc, h.id desc limit 1;
  if v_message is null then return jsonb_build_object('recorded', false, 'notified', false); end if;
  if p_level = 'HIGH' then delete from companion_private.crisis_events where message_id = v_message and level = 'CONCERN'; end if;
  return public.chat_crisis_note(m.chat_id, v_message, p_level, case p_level when 'HIGH' then 'SUICIDE' else 'HOPELESS' end, p_notice);
end $function$
;
-- called by: companion_api
