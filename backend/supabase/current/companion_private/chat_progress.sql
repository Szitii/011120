CREATE OR REPLACE FUNCTION companion_private.chat_progress(c companion_private.chats)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'typing', case when exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT' and x.shown_at > now())
      then coalesce((select jsonb_agg(distinct x.companion_id) from companion_private.chat_messages x
        where x.chat_id = c.id and x.status = 'SENT' and x.typing_at <= now() and x.shown_at > now()), '[]')
      else coalesce((select case when not x.optional and x.typing_at <= now()
          -- A turn that waits for the Owner's own agent is being written once the agent has taken it.
          and (x.local_agent_key is null or x.claimed_at > now() - interval '2 minutes') then jsonb_build_array(x.companion_id) end
        from companion_private.chat_messages x
        join companion_private.chat_members m on m.chat_id = x.chat_id and m.companion_id = x.companion_id
        where x.chat_id = c.id and x.status = 'PENDING' order by x.created_at, m.position, x.id limit 1), '[]') end,
    'recording', coalesce((select jsonb_agg(distinct x.companion_id) from companion_private.chat_messages x
      join companion_private.chat_audio a on a.message_id = x.id
      where x.chat_id = c.id and x.status = 'SENT' and x.typing_at <= now() and x.shown_at > now()), '[]'),
    'replying', exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id
      and (x.status = 'PENDING' or x.shown_at > now())))
    || coalesce((select jsonb_build_object('activities', x.activities) from companion_private.chat_messages x
      where x.chat_id = c.id and (x.status = 'PENDING' or x.shown_at > now())
        and x.activities is not null and jsonb_array_length(x.activities) > 0
      order by x.created_at, x.id limit 1), '{}'::jsonb)
$function$
;
-- called by: nobody but other functions
