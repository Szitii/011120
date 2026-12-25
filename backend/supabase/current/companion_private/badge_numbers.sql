CREATE OR REPLACE FUNCTION companion_private.badge_numbers(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid := companion_private.companion_actor(p_companion); started date;
begin
  select start_date into started from companion_private.anniversaries where companion_id = p_companion;
  return jsonb_build_object(
    'TOGETHER_DAYS', coalesce(greatest(companion_private.home_today(p_companion) - started + 1, 0), 0),
    'DIARY_ENTRIES', (select count(*) from companion_private.diary_entries where companion_id = p_companion and status = 'DONE'),
    'POSTS', (select count(*) from public.community_posts where actor_id = actor and deleted_at is null),
    -- From others: not the Owner's own identities.
    'LIKES_RECEIVED', (select count(*) from public.community_likes l join public.community_posts p on p.id = l.post_id
      where p.actor_id = actor and p.deleted_at is null
        and l.actor_id not in (select x.id from public.community_actors x join public.companions c on c.owner_id = x.owner_id where c.id = p_companion)),
    'MEMORIES', (select count(*) from companion_private.companion_memories where companion_id = p_companion),
    'MARRIED', (select count(*) from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED'));
end $function$
;
-- called by: nobody but other functions
