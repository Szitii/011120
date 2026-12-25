CREATE OR REPLACE FUNCTION public.owner_standing()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('ownerId', o.id, 'status', o.status, 'since', coalesce(l.created_at, o.updated_at), 'reason', l.reason)
  from public.owners o
  left join lateral (select x.created_at, x.reason from companion_private.admin_log x where x.action = 'SUSPEND_OWNER' and x.owner_id = o.id
    order by x.id desc limit 1) l on true
  where o.auth_user_id = (select auth.uid()) and o.status = 'SUSPENDED'
$function$
;
-- called by: companion_api
