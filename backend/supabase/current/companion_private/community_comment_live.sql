CREATE OR REPLACE FUNCTION companion_private.community_comment_live(p_comment uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $function$
begin
  return (select exists(select 1 from public.community_comments c where c.id = p_comment and c.deleted_at is null
    and (c.parent_comment_id is null or exists(select 1 from public.community_comments r where r.id = c.parent_comment_id
      and r.deleted_at is null and companion_private.community_visible(r.actor_id, p_viewer)))));
end $function$
;
-- called by: nobody but other functions
