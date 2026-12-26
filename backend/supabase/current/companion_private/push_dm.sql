CREATE OR REPLACE FUNCTION companion_private.push_dm()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.dm_conversations%rowtype; v_to uuid; v_owner uuid; v_name text;
begin
  if not companion_private.feature_on('PUSH') or not companion_private.feature_on('USER_DMS') then return null; end if;
  select * into c from companion_private.dm_conversations where id = new.conversation_id;
  v_to := case when c.actor_low = new.sender_id then c.actor_high else c.actor_low end;
  select owner_id into v_owner from public.community_actors where id = v_to;
  if c.state = 'DECLINED' or not companion_private.dm_reachable(v_to) or companion_private.dm_blocked(new.sender_id, v_to)
      or companion_private.dm_minor_blocked(new.sender_id, v_to)
      or not exists(select 1 from companion_private.push_devices d where d.owner_id = v_owner and d.messages)
      or exists(select 1 from companion_private.dm_messages m
        join companion_private.dm_members mm on mm.conversation_id = m.conversation_id and mm.actor_id = v_to
        where m.conversation_id = c.id and m.sender_id <> v_to and m.id <> new.id
          and (mm.read_at is null or m.created_at > mm.read_at)) then
    return null;
  end if;
  v_name := companion_private.community_actor_json(new.sender_id)->>'displayName';
  insert into companion_private.push_outbox(owner_id, category, title, body, data, dm_message_id, due_at, expires_at)
    values (v_owner, 'MESSAGE', coalesce(nullif(left(btrim(v_name), 40), ''), '有人'),
      case when c.state = 'REQUEST' then '想和你私信' else '给你发了一条私信' end,
      jsonb_build_object('kind', case when c.state = 'REQUEST' then 'DM_REQUEST' else 'DM' end,
        'conversationId', c.id, 'messageId', new.id),
      new.id, new.created_at + interval '5 seconds', new.created_at + interval '1 hour');
  return null;
exception when others then
  return null;
end $function$
;
-- called by: nobody but other functions
