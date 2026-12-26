CREATE OR REPLACE FUNCTION public.skill_texts(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('title', q.title, 'body', q.body, 'tool', q.tool))
      order by q.rank, q.place, q.id) from (
    select * from (
      select case when s.author_id is null then 0 else 1 end as rank,
          case when s.author_id is null then s.position::numeric else extract(epoch from k.created_at) end as place, s.id, s.title, s.body, s.tool
        from companion_private.companion_skills k join companion_private.skills s on s.id = k.skill_id
        where k.companion_id = c and companion_private.skill_live(s)
      union all
      select 2, extract(epoch from w.created_at), w.id, w.title, w.body, null from companion_private.own_skills w
        where w.companion_id = c and w.enabled) x
    order by x.rank, x.place, x.id limit 5) q), '[]');
end $function$
;
-- called by: companion_api
