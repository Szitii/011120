CREATE OR REPLACE FUNCTION companion_admin.chat_access_list()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.chat_access_json(q) order by q.status <> 'PENDING', q.created_at desc)
    from (
      select r.* from companion_private.chat_access_requests r where companion_private.admin_supervisor() and r.status = 'PENDING'
        and not companion_private.data_hidden(r.owner_id)
      union all
      (select r.* from companion_private.chat_access_requests r
        where case when companion_private.admin_supervisor() then r.status <> 'PENDING' else r.requested_by = session_user end
          and not companion_private.data_hidden(r.owner_id)
        order by r.created_at desc limit 50)) q), '[]'))
$function$
;
-- called by: companion_admin, companion_support
