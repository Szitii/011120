CREATE OR REPLACE FUNCTION companion_private.chat_queue_followup(c companion_private.chats)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare since timestamptz;
begin
  if c.direct_companion_id is not null then return; end if;
  select max(shown_at) into since from companion_private.chat_messages where chat_id = c.id and companion_id is null;
  if since is null
    or (select count(*) from companion_private.chat_messages where chat_id = c.id and companion_id is not null
        and status = 'SENT' and part = 1 and created_at >= since) >= 8
    or (select count(*) from companion_private.chat_messages where chat_id = c.id and companion_id is not null
        and part = 1 and created_at >= since) >= 16 then
    return;
  end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
  select c.id, m.companion_id, 'PENDING', 'COMPANION', true
  from companion_private.chat_members m
  left join companion_private.chat_settings s on s.companion_id = m.companion_id
  cross join lateral (select max(x.shown_at) as last_at from companion_private.chat_messages x
    where x.chat_id = c.id and x.companion_id = m.companion_id and x.status in ('SENT', 'PASSED', 'FAILED', 'BLOCKED')) mine
  where m.chat_id = c.id and companion_private.chat_companion_ok(c.owner_id, m.companion_id)
    and companion_private.chat_interaction_limit(coalesce(s.companion_interaction, 'NORMAL'))
      > (select count(*) from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
        and x.reply_to = 'COMPANION' and x.part = 1 and x.status in ('SENT', 'PASSED', 'FAILED', 'BLOCKED') and x.created_at >= since)
    and exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT'
      and x.companion_id is not null and x.companion_id <> m.companion_id
      and x.shown_at > greatest(since, coalesce(mine.last_at, since)))
  order by mine.last_at asc nulls first, m.position
  limit 1;
end $function$
;
-- called by: nobody but other functions
