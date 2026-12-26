CREATE OR REPLACE FUNCTION public.badges_get(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); n jsonb := companion_private.badges_award(c);
begin
  return jsonb_build_object('public', companion_private.badge_shown(c),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'description', b.description,
        'earnedAt', e.earned_at,
        'progress', case when e.badge_id is null and b.metric <> 'MANUAL'
          then jsonb_build_object('now', least((n->>b.metric)::integer, b.threshold), 'target', b.threshold) end)
      order by e.badge_id is null, b.position, b.id)
      from companion_private.badges b left join companion_private.companion_badges e on e.badge_id = b.id and e.companion_id = c
      where e.badge_id is not null or (b.enabled and b.metric <> 'MANUAL')), '[]'));
end $function$
;
-- called by: companion_api
