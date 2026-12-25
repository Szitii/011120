CREATE OR REPLACE FUNCTION public.push_claim(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  if not companion_private.feature_on('PUSH') then
    delete from companion_private.push_outbox;
    return '[]'::jsonb;
  end if;
  delete from companion_private.push_outbox q
    where q.expires_at <= now()
      or (q.attempts >= 3 and q.claimed_at < now() - interval '2 minutes')
      or exists(select 1 from companion_private.chat_messages m
        join companion_private.chat_reads r on r.chat_id = m.chat_id and r.owner_id = q.owner_id
        where m.id = q.message_id and (r.read_at, r.read_id) >= (m.shown_at, m.id))
      or exists(select 1 from companion_private.dm_messages m
        join companion_private.dm_members mm on mm.conversation_id = m.conversation_id and mm.actor_id <> m.sender_id
        join companion_private.dm_conversations c on c.id = m.conversation_id
        where m.id = q.dm_message_id and (mm.read_at >= m.created_at or c.state = 'DECLINED'
          or companion_private.dm_blocked(m.sender_id, mm.actor_id) or not companion_private.feature_on('USER_DMS')))
      or (q.data->>'kind' = 'SUPPORT' and exists(select 1 from companion_private.feedback f
        where f.owner_id = q.owner_id and f.owner_read_at >= q.created_at));
  with due as (
    select q.id from companion_private.push_outbox q
    where q.due_at <= now() and q.attempts < 3 and (q.claimed_at is null or q.claimed_at < now() - interval '2 minutes')
    order by q.due_at, q.id limit greatest(0, least(coalesce(p_limit, 0), 100)) for update skip locked),
  taken as (
    update companion_private.push_outbox q set claimed_at = now(), attempts = q.attempts + 1 from due where q.id = due.id
    returning q.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'data', t.data,
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('provider', d.provider, 'token', d.token, 'platform', d.platform)
          order by d.installation_id), '[]')
        from companion_private.push_devices d where d.owner_id = t.owner_id and companion_private.push_signed_in(d.session_id) and case t.category
          when 'MESSAGE' then d.messages when 'COMMUNITY' then d.community_interactions else d.companion_activity end
          and (t.data->>'kind' = 'REMINDER' or coalesce(t.data->>'chatId', t.data->>'conversationId') is null
            or coalesce(t.data->>'chatId', t.data->>'conversationId')::uuid <> all(d.muted_chats))))
      order by t.due_at, t.id), '[]')
    into result from taken t;
  return result;
end $function$
;
-- called by: companion_api
