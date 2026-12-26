CREATE OR REPLACE FUNCTION companion_private.life_now(p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not companion_private.feature_on('COMPANION_LIFE') then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('day', l.day, 'body', l.body) order by l.day desc)
    from companion_private.companion_life l, companion_private.owner_today(p_companion) t(today)
    where l.companion_id = p_companion and l.status = 'DONE' and l.day <= today and l.day >= today - 1), '[]'::jsonb) end
$function$
;
-- called by: nobody but other functions
