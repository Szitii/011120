CREATE OR REPLACE FUNCTION public.chat_activity_set(p_reply uuid, p_claim uuid, p_activities jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_chat uuid;
begin
  if p_activities is not null and jsonb_typeof(p_activities) <> 'array' then
    raise exception using errcode='22023', message='invalid activities';
  end if;
  select chat_id into v_chat from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = v_chat and owner_id = companion_private.chat_owner() for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply;
  if not found or m.status <> 'PENDING' or m.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  update companion_private.chat_messages set activities = p_activities where id = m.id;
  return jsonb_build_object('accepted', true);
end $function$
;
-- called by: companion_api
