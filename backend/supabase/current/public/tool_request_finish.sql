CREATE OR REPLACE FUNCTION public.tool_request_finish(p_request uuid, p_ok boolean, p_result text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); t companion_private.tool_requests%rowtype; c companion_private.chats%rowtype;
begin
  select r.* into t from companion_private.tool_requests r join companion_private.chat_messages m on m.id = r.message_id
    join companion_private.chats x on x.id = m.chat_id
    where r.id = p_request and x.owner_id = o and r.status = 'RUNNING' for update of r;
  if not found then raise exception using errcode='55000', message='request is not running'; end if;
  update companion_private.tool_requests set status = case when coalesce(p_ok, false) then 'DONE' else 'FAILED' end,
    result = left(coalesce(p_result, ''), 4000) where id = t.id returning * into t;
  select x.* into c from companion_private.chats x join companion_private.chat_messages m on m.chat_id = x.id where m.id = t.message_id;
  c := companion_private.chat_for(c.id);
  if companion_private.chat_companion_ok(c.owner_id, t.companion_id)
    and not exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = t.companion_id and x.status = 'PENDING'
      and (x.claim_id is null or x.claimed_at < now() - interval '2 minutes')) then
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, typing_at)
      values (c.id, t.companion_id, 'PENDING', 'OWNER', false, now() + companion_private.chat_seconds(1));
    update companion_private.chats set active_at = now() where id = c.id returning * into c;
  end if;
  return jsonb_build_object('request', companion_private.tool_request_json(t)) || companion_private.chat_progress(c);
end $function$
;
-- called by: companion_api
