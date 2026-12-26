CREATE OR REPLACE FUNCTION companion_private.community_notice_shown(nt community_notifications)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 2000
 SET search_path TO ''
AS $function$
begin
  return (select companion_private.community_visible(nt.actor_id, nt.recipient_id)
    and (nt.kind = 'FOLLOW' and exists(select 1 from public.community_follows f where f.actor_id = nt.actor_id and f.target_id = nt.recipient_id)
      or nt.kind in ('COMMENT', 'REPLY') and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and companion_private.community_comment_live(nt.comment_id, nt.recipient_id)
      or nt.kind = 'LIKE' and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and exists(select 1 from public.community_likes l where l.post_id = nt.post_id and l.actor_id = nt.actor_id)
      or nt.kind = 'MENTION' and companion_private.community_post_visible(nt.post_id, nt.recipient_id)
        and (nt.comment_id is null or companion_private.community_comment_live(nt.comment_id, nt.recipient_id))));
end $function$
;
-- called by: nobody but other functions
