CREATE OR REPLACE FUNCTION companion_private.community_mentions_json(p_mentions uuid[], p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 500
 SET search_path TO ''
AS $function$
begin
  return (select coalesce(jsonb_agg(companion_private.community_actor_json(m) order by n), '[]')
  from unnest(p_mentions) with ordinality t(m, n) where companion_private.community_visible(m, p_viewer));
end $function$
;
-- called by: nobody but other functions
