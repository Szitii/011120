CREATE OR REPLACE FUNCTION companion_private.follow_ups_due(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not companion_private.feature_on('COMPANION_FOLLOW_UP') then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('id', q.id, 'body', q.body, 'askOn', q.ask_on) order by q.ask_on, q.created_at, q.id)
    from (select f.* from companion_private.companion_follow_ups f, companion_private.owner_today(p_companion) t(today)
      where f.companion_id = p_companion and f.ask_on <= today and f.ask_on > today - companion_private.follow_up_days()
      order by f.ask_on, f.created_at, f.id limit 3) q), '[]'::jsonb) end
$function$
;
-- called by: nobody but other functions
