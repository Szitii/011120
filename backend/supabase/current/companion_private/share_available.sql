CREATE OR REPLACE FUNCTION companion_private.share_available(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.community_post_visible(p_post, p_viewer)
    and case p_kind
      when 'POST' then p_comment is null
      when 'COMMENT' then exists(select 1 from public.community_comments c where c.id = p_comment and c.post_id = p_post
        and c.deleted_at is null and companion_private.community_visible(c.actor_id, p_viewer)
        and companion_private.community_comment_live(c.id, p_viewer))
      else false end
$function$
;
-- called by: nobody but other functions
