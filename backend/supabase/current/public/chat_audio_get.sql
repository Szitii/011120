CREATE OR REPLACE FUNCTION public.chat_audio_get(p_chat uuid, p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; a companion_private.chat_audio%rowtype;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner();
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  select x.* into a from companion_private.chat_audio x join companion_private.chat_messages m on m.id = x.message_id
    where m.id = p_message and m.chat_id = c.id and m.status = 'SENT' and m.shown_at <= now();
  if not found then raise exception using errcode='P0001', message='audio not found'; end if;
  return jsonb_build_object('mime', a.mime, 'durationMs', a.duration_ms, 'data', encode(a.bytes, 'base64'));
end $function$
;
-- called by: companion_api
