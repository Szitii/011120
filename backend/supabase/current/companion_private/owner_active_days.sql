CREATE OR REPLACE FUNCTION companion_private.owner_active_days(p_from timestamp with time zone, p_to timestamp with time zone)
 RETURNS TABLE(owner_id uuid, day date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select distinct x.owner_id, (x.at at time zone 'Asia/Shanghai')::date from (
    select c.owner_id, m.created_at as at from companion_private.chat_messages m
      join companion_private.chats c on c.id = m.chat_id
      where m.companion_id is null and m.created_at >= p_from and m.created_at < p_to
    union all
    select a.owner_id, y.at from public.community_actors a cross join lateral (
      select created_at as at from public.community_posts where actor_id = a.id and created_at >= p_from and created_at < p_to
      union all select created_at from public.community_comments where actor_id = a.id and created_at >= p_from and created_at < p_to
      union all select created_at from public.community_likes where actor_id = a.id and created_at >= p_from and created_at < p_to
      union all select created_at from public.community_follows where actor_id = a.id and created_at >= p_from and created_at < p_to
      union all select created_at from companion_private.dm_messages where sender_id = a.id and created_at >= p_from and created_at < p_to
    ) y where a.kind = 'HUMAN') x
$function$
;
-- called by: nobody but other functions
