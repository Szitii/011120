CREATE OR REPLACE FUNCTION companion_private.report_media_json(p_report uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('position', h.position, 'path', h.object_name,
      'status', coalesce(m.review_status, 'GONE'), 'heldUntil', h.held_until) order by h.position), '[]')
  from companion_private.report_media h left join companion_private.post_media m on m.object_name = h.object_name
  where h.report_id = p_report and h.held_until > now()
$function$
;
-- called by: nobody but other functions
