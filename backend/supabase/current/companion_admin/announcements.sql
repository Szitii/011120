CREATE OR REPLACE FUNCTION companion_admin.announcements()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'operator', a.operator,
      'createdAt', a.created_at, 'endsAt', a.ends_at, 'withdrawnAt', a.withdrawn_at, 'withdrawnBy', a.withdrawn_by,
      'live', companion_private.announcement_live(a)) order by a.created_at desc, a.id desc)
    from (select * from companion_private.announcements order by created_at desc, id desc limit 50) a), '[]'))
$function$
;
-- called by: companion_admin, companion_support
