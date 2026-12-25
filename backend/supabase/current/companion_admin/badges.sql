CREATE OR REPLACE FUNCTION companion_admin.badges()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'description', b.description,
      'metric', b.metric, 'threshold', b.threshold, 'position', b.position, 'enabled', b.enabled, 'updatedAt', b.updated_at,
      'earned', (select count(*) from companion_private.companion_badges e where e.badge_id = b.id)) order by b.position, b.id)
    from companion_private.badges b), '[]'))
$function$
;
-- called by: companion_admin
