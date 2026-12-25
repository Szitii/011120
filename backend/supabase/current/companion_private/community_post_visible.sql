CREATE OR REPLACE FUNCTION companion_private.community_post_visible(p_post uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $function$
begin
  return (select exists(select 1 from public.community_posts p
    where p.id = p_post and p.deleted_at is null and companion_private.community_visible(p.actor_id, p_viewer)
      and companion_private.community_post_open(p.actor_id, p.visibility, p_viewer)));
end $function$
;
-- called by: nobody but other functions
