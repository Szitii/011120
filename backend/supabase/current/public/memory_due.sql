CREATE OR REPLACE FUNCTION public.memory_due(p_limit integer, p_platform boolean, p_versions jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('companionId', d.id, 'subject', d.subject) order by d.active_at), '[]')
    from (
      select c.id, o.auth_user_id as subject, ch.active_at
      from companion_private.chats ch
      join public.companions c on c.id = ch.direct_companion_id and c.status = 'ACTIVE'
      join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
      left join companion_private.companion_connections k on k.companion_id = c.id
      left join companion_private.chat_settings s on s.companion_id = c.id
      left join companion_private.memory_notes n on n.companion_id = c.id
      where ch.direct_companion_id is not null and ch.active_at > now() - interval '7 days'
        -- A chat is active no earlier than its Owner's last message: noted up to there, there is nothing to read.
        and (n.covers_until is null or n.covers_until < ch.active_at)
        and case when k.companion_id is null then p_platform else k.kind = 'BYOK' end
        and companion_private.chat_binding(ch.owner_id, c.id) is null
        and (n.claim_id is null or n.claimed_at < now() - interval '3 minutes')
        and (n.failed_at is null or n.failed_at < now() - interval '1 hour')
        and companion_private.owner_let_in(o.id, p_versions)
        and companion_private.memory_ready(ch.id, n.covers_until, coalesce(s.auto_memory, 'SOMETIMES'))
      order by ch.active_at
      limit greatest(0, least(p_limit, 100))) d);
end $function$
;
-- called by: companion_api
