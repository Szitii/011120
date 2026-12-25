CREATE OR REPLACE FUNCTION public.agent_list_drafts(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.agent_settings%rowtype;
begin
  s := companion_private.agent_settings_for(p_kind, p_id);
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object(
      'id', d.id, 'kind', case when d.post_id is null then 'POST' else 'COMMENT' end,
      'postId', d.post_id, 'body', d.body, 'createdAt', d.created_at) order by d.created_at desc, d.id desc)
    from companion_private.agent_drafts d where d.actor_id = s.actor_id and d.status = 'PENDING'), '[]'));
end $function$
;
-- called by: companion_api
