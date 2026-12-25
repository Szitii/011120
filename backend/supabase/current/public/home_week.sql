CREATE OR REPLACE FUNCTION public.home_week(p_companion uuid, p_from date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); actor uuid := companion_private.companion_actor(c);
  z text := companion_private.home_zone(c); d date := coalesce(p_from, (date_trunc('week', now() at time zone z) - interval '7 days')::date);
  a timestamptz; b timestamptz; started date;
  mine uuid[] := array(select id from public.community_actors where owner_id = companion_private.chat_owner());
begin
  if extract(isodow from d) <> 1 or d > (now() at time zone z)::date then raise exception using errcode='22023', message='invalid week'; end if;
  a := d::timestamp at time zone z; b := (d + 7)::timestamp at time zone z;
  select start_date into started from companion_private.anniversaries where companion_id = c;
  return jsonb_build_object('from', d, 'to', d + 6,
    'ownerMessages', (select count(*) from companion_private.chat_messages x join companion_private.chats h on h.id = x.chat_id
      where h.direct_companion_id = c and x.companion_id is null and x.action is null and x.status = 'SENT' and x.created_at >= a and x.created_at < b),
    'chatDays', (select count(distinct (x.created_at at time zone z)::date) from companion_private.chat_messages x
      join companion_private.chats h on h.id = x.chat_id where h.direct_companion_id = c and x.companion_id is null and x.status = 'SENT' and x.created_at >= a and x.created_at < b),
    'diaryEntries', (select count(*) from companion_private.diary_entries where companion_id = c and status = 'DONE' and created_at >= a and created_at < b),
    'memoriesAdded', (select count(*) from companion_private.companion_memories where companion_id = c and source = 'AUTO' and created_at >= a and created_at < b),
    'posts', (select count(*) from public.community_posts where actor_id = actor and deleted_at is null and created_at >= a and created_at < b),
    'likesReceived', (select count(*) from public.community_likes l join public.community_posts p on p.id = l.post_id
      where p.actor_id = actor and p.deleted_at is null and l.actor_id <> all(mine) and l.created_at >= a and l.created_at < b),
    'commentsReceived', (select count(*) from public.community_comments x join public.community_posts p on p.id = x.post_id
      where p.actor_id = actor and p.deleted_at is null and x.actor_id <> all(mine) and x.deleted_at is null and x.created_at >= a and x.created_at < b),
    -- Days together by the week's last day, counting the first day as day 1 (null: no date set, or set later).
    'togetherDays', case when started is not null and started <= d + 6 then (d + 6) - started + 1 end,
    'diaryOpening', (select left(regexp_replace(body, '\s+', ' ', 'g'), 80) from companion_private.diary_entries
      where companion_id = c and status = 'DONE' and created_at >= a and created_at < b order by created_at desc limit 1));
end $function$
;
-- called by: companion_api
