CREATE OR REPLACE FUNCTION public.feedback_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.feedback_owner();
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.feedback_json(q.id) order by q.updated_at desc, q.id desc)
    from (select id, updated_at from companion_private.feedback where owner_id = o order by updated_at desc, id desc limit 50) q), '[]'));
end $function$
;
-- called by: companion_api
