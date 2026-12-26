CREATE OR REPLACE FUNCTION companion_private.share_prompt_json(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not companion_private.share_available(p_kind, p_post, p_comment, p_viewer)
      then jsonb_build_object('kind', p_kind, 'available', false)
    else jsonb_build_object('kind', p_kind, 'available', true, 'public', p.visibility = 'PUBLIC',
      'author', case p_kind when 'POST' then companion_private.community_actor_json(p.actor_id)->>'displayName'
        else companion_private.community_actor_json(c.actor_id)->>'displayName' end,
      'body', left(case p_kind when 'POST' then p.body else c.body end, 1000),
      'post', case when p_kind = 'COMMENT' then jsonb_build_object(
        'author', companion_private.community_actor_json(p.actor_id)->>'displayName', 'body', left(p.body, 500)) end) end
  from (select 1) one
  left join public.community_posts p on p.id = p_post
  left join public.community_comments c on c.id = p_comment and c.post_id = p_post
$function$
;
-- called by: nobody but other functions
