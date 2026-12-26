CREATE OR REPLACE FUNCTION public.media_can_read(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.media_own(p_name) or exists(
    select 1 from companion_private.post_media m
    join public.community_posts p on p.id = m.post_id
    cross join companion_private.media_actors() v(id)
    where m.object_name = p_name and m.review_status = 'VISIBLE' and p.deleted_at is null
      and companion_private.community_visible(p.actor_id, v.id)
      and companion_private.community_post_open(p.actor_id, p.visibility, v.id))
  or (public.media_is_avatar(p_name) and (
    exists(select 1 from public.owners o join public.community_actors t on t.owner_id = o.id and t.kind = 'HUMAN'
      cross join companion_private.media_actors() v(id)
      where o.avatar_url = 'upload:' || substr(p_name, 8) and companion_private.community_visible(t.id, v.id))
    or exists(select 1 from public.companions c join public.social_twins st on st.companion_id = c.id
      join public.community_actors t on t.social_twin_id = st.id
      cross join companion_private.media_actors() v(id)
      where c.avatar = 'upload:' || substr(p_name, 8) and companion_private.community_visible(t.id, v.id))))
$function$
;
-- called by: authenticated
