CREATE OR REPLACE FUNCTION public.chat_send_voice(p_chat uuid, p_body text, p_key text, p_audio jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; sent jsonb;
begin
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if found then
    return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
  end if;
  if p_audio is null or jsonb_typeof(p_audio) <> 'object' then
    raise exception using errcode='22023', message='invalid voice message';
  end if;
  -- The day's limit is asked before the recording is recognised (chat_voice_left): by now it is paid for
  -- and counted, and refusing the message would only lose it.
  sent := public.chat_send(p_chat, p_body, '{}', p_key);
  insert into companion_private.chat_audio(message_id, mime, duration_ms, characters, bytes)
    values ((sent -> 'message' ->> 'id')::uuid, p_audio ->> 'mime', (p_audio ->> 'durationMs')::integer, 0,
      decode(p_audio ->> 'data', 'base64'));
  select * into m from companion_private.chat_messages where id = (sent -> 'message' ->> 'id')::uuid;
  return sent || jsonb_build_object('message', companion_private.chat_message_json(m));
end $function$
;
-- called by: companion_api
