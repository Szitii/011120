CREATE OR REPLACE FUNCTION public.owner_closing()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('ownerId', o.id, 'closedAt', coalesce(o.closed_at, o.updated_at))
  from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'DELETED'
$function$
;
-- called by: companion_api
