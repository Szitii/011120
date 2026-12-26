CREATE OR REPLACE FUNCTION public.home_badges()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  return jsonb_build_object(
    'chats', (select coalesce(sum(companion_private.chat_unread(c)), 0) from companion_private.chats c where c.owner_id = o),
    'ownerInbox', (select count(*) from public.life_event_inbox where owner_id = o and read_at is null),
    'community', coalesce((select jsonb_agg(jsonb_build_object(
        'actorKind', case when a.kind = 'HUMAN' then 'OWNER' else 'COMPANION' end,
        'actorId', coalesce(t.companion_id, a.owner_id),
        'unread', (select count(*) from (select 1 from public.community_notifications nt
          where nt.recipient_id = a.id and nt.read_at is null and companion_private.community_notice_shown(nt) limit 100) q))
      order by a.kind desc, a.created_at, a.id)
      from public.community_actors a
      left join public.social_twins t on t.id = a.social_twin_id
      left join public.companions co on co.id = t.companion_id
      where a.owner_id = o and (a.kind = 'HUMAN' or (t.status <> 'SUSPENDED' and co.status not in ('DELETED', 'QUARANTINED')))), '[]'),
    'feedback', (select count(*) from companion_private.feedback f where f.owner_id = o
      and exists(select 1 from companion_private.feedback_messages m
        where m.feedback_id = f.id and m.author <> 'OWNER' and m.created_at > f.owner_read_at)),
    'support', companion_private.support_unread(o)) || companion_private.dm_badges(o);
end $function$
;
-- called by: companion_api
