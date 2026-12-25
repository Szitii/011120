CREATE OR REPLACE FUNCTION companion_private.community_mark_ai(p_actor uuid, p_action text, p_item jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := (p_item->>'id')::uuid;
begin
  if p_action = 'POST' then
    update public.community_posts set source = 'AI_AUTONOMOUS' where id = v_id and actor_id = p_actor;
    return companion_private.community_post_json(v_id, p_actor);
  elsif p_action = 'COMMENT' then
    update public.community_comments set source = 'AI_AUTONOMOUS' where id = v_id and actor_id = p_actor;
    return companion_private.community_comment_json(v_id, p_actor);
  end if;
  return p_item;
end $function$
;
-- called by: nobody but other functions
