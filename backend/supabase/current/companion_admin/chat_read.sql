CREATE OR REPLACE FUNCTION companion_admin.chat_read(p_chat uuid, p_reason text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select * into c from companion_private.chats where id = p_chat;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  if companion_private.data_hidden(c.owner_id) then raise exception using errcode='42501', message='data access not granted'; end if;
  -- 客服 read only a chat a 主管 let them read, until it runs out.
  if not companion_private.admin_supervisor() and not exists(select 1 from companion_private.chat_access_requests r
      where r.chat_id = c.id and r.requested_by = session_user and r.status = 'APPROVED' and r.expires_at > now()) then
    raise exception using errcode='42501', message='chat access not approved';
  end if;
  perform companion_private.admin_note('READ_CHAT', 'CHAT', c.id::text, c.owner_id, p_reason,
    jsonb_build_object('before', p_before_at));
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.id desc), '[]') into items from (
    select m.created_at, m.id, jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
      'status', m.status, 'failure', m.failure, 'createdAt', m.created_at) as item
    from companion_private.chat_messages m
    where m.chat_id = c.id and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
    order by m.created_at desc, m.id desc limit 51) q;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object(
    'chat', jsonb_build_object('id', c.id, 'ownerId', c.owner_id, 'title', c.title, 'direct', c.direct_companion_id is not null,
      'members', companion_private.chat_members_json(c.id)),
    'items', items,
    'next', case when n > 50 then jsonb_build_object('at', last_item->'createdAt', 'id', last_item->'id') end);
end $function$
;
-- called by: companion_admin, companion_support
