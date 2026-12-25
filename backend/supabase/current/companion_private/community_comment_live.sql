CREATE OR REPLACE FUNCTION companion_private.community_comment_live(p_comment uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $function$
begin
  return (select exists(select 1 from public.community_comments c join public.community_posts p on p.id = c.post_id
      cross join lateral (select companion_private.community_shut_out(p.actor_id) as shut offset 0) o
    where c.id = p_comment and c.deleted_at is null and (c.actor_id = p_viewer or c.actor_id <> all(o.shut))
    and (c.parent_comment_id is null or exists(select 1 from public.community_comments r where r.id = c.parent_comment_id
      and r.deleted_at is null and companion_private.community_visible(r.actor_id, p_viewer) and (r.actor_id = p_viewer or r.actor_id <> all(o.shut))))));
end $function$
;
-- called by: nobody but other functions
