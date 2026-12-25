CREATE OR REPLACE FUNCTION companion_private.community_actor_json(p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $function$
begin
  return (select jsonb_build_object(
    'id', a.id,
    'kind', a.kind,
    'displayName', case when a.kind = 'HUMAN'
      then coalesce(a.human_display_name, o.display_name, '社区居民') else s.display_name end,
    'handle', case when a.kind = 'HUMAN' then 'human_' || replace(a.id::text, '-', '') else s.handle end,
    'bio', case when a.kind = 'HUMAN' then a.human_bio else coalesce(s.public_document->>'bio', '') end,
    'avatar', case when a.kind = 'HUMAN' then o.avatar_url else c.avatar end
  )
  from public.community_actors a
  join public.owners o on o.id = a.owner_id
  left join public.social_twins t on t.id = a.social_twin_id
  left join public.companions c on c.id = t.companion_id
  left join public.social_personas s on s.id = t.active_social_persona_id
  where a.id = p_actor);
end $function$
;
-- called by: nobody but other functions
