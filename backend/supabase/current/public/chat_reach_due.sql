CREATE OR REPLACE FUNCTION public.chat_reach_due(p_limit integer, p_platform boolean, p_versions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.feature_on('COMPANION_REACH') then return '[]'; end if;
  return (with wanted as (
      select ch.direct_companion_id as id, ch.active_at from companion_private.chats ch
      join companion_private.chat_settings s on s.companion_id = ch.direct_companion_id and s.proactive <> 'OFF'
      join public.companions c on c.id = s.companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      -- A chat is active no earlier than its Owner's last message, and nobody is written to after 7 days of silence.
      where ch.direct_companion_id is not null and ch.active_at > now() - interval '7 days'
        and companion_private.owner_let_in(o.id, p_versions)
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id)
          or companion_private.chat_binding(ch.owner_id, s.companion_id) is not null)
        and companion_private.chat_greeting_due(ch, s.proactive)
      order by ch.active_at limit greatest(0, least(p_limit, 100))),
    -- A turn of its own that the Owner's agent never fetched: chat_reach_begin lets it go.
    hanging as (
      select ch.direct_companion_id as id, ch.active_at from companion_private.chat_messages h
      join companion_private.chats ch on ch.id = h.chat_id
      join companion_private.chat_settings s on s.companion_id = ch.direct_companion_id
      where h.status = 'PENDING' and h.local_agent_key is not null and h.reply_to = 'SELF'
        and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'
        and companion_private.owner_let_in(ch.owner_id, p_versions))
    select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.since), '[]')
    from (select c.id, o.auth_user_id as subject, q.active_at as since
      from (select * from wanted union select * from hanging) q
      join public.companions c on c.id = q.id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      order by q.active_at limit greatest(0, least(p_limit, 100))) d);
end $function$
;
-- called by: companion_api
