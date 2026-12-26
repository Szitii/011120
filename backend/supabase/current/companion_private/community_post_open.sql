CREATE OR REPLACE FUNCTION companion_private.community_post_open(p_author uuid, p_visibility text, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 50
 SET search_path TO ''
AS $function$
begin
  return (select p_visibility = 'PUBLIC' or p_author = p_viewer
    or (p_visibility = 'FOLLOWERS' and exists(select 1 from public.community_follows f
      where f.actor_id = p_viewer and f.target_id = p_author)));
end $function$
;
-- called by: nobody but other functions
