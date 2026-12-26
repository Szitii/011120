CREATE OR REPLACE FUNCTION public.chat_mark_read(p_chat uuid, p_message uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = companion_private.chat_owner();
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  select * into m from companion_private.chat_messages
  where id = p_message and chat_id = c.id and status in ('SENT', 'FAILED', 'BLOCKED', 'RECALLED') and shown_at <= now();
  if not found then raise exception using errcode='P0001', message='message not found'; end if;
  insert into companion_private.chat_reads as r (chat_id, owner_id, read_at, read_id) values (c.id, c.owner_id, m.shown_at, m.id)
  on conflict (chat_id, owner_id) do update set read_at = excluded.read_at, read_id = excluded.read_id
    where (excluded.read_at, excluded.read_id) > (r.read_at, r.read_id);
  return companion_private.chat_json(c);
end $function$
;
-- called by: companion_api
