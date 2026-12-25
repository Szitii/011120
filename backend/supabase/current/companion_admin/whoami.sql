CREATE OR REPLACE FUNCTION companion_admin.whoami()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('login', session_user::text, 'supervisor', companion_private.admin_supervisor(),
    'controller', companion_private.data_controller(), 'data', companion_private.data_level(),
    'dataDue', case when companion_private.data_level() <> 'NONE' then (select count(*) from public.owners o, companion_private.closed_account_policy p
      where o.status = 'DELETED' and coalesce(o.closed_at, o.updated_at) + make_interval(days => p.keep_days) <= now()
        and not exists(select 1 from companion_private.account_purges a where a.owner_id = o.id)) end,
    'limits', jsonb_build_object('creditsPerAction', l.credits_per_action, 'creditsPerDay', l.credits_per_day,
      'chatAccessHours', l.chat_access_hours, 'updatedAt', l.updated_at),
    'creditsToday', coalesce((select sum(abs((x.detail->>'credits')::bigint)) from companion_private.admin_log x
      where x.action = 'WALLET_ADJUST' and x.operator = session_user
        and x.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0))
  from companion_private.support_limits l
$function$
;
-- called by: companion_admin, companion_support
