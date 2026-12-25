CREATE OR REPLACE FUNCTION public.skill_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  return jsonb_build_object('maxEnabled', 5,
    'official', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary,
        'enabled', exists(select 1 from companion_private.companion_skills k where k.companion_id = c and k.skill_id = s.id))
        order by s.position, s.title, s.id)
      from companion_private.skills s where s.enabled and s.author_id is null), '[]'),
    'shared', coalesce((select jsonb_agg(companion_private.shared_skill_json(s, o, c) order by k.created_at, s.id)
      from companion_private.companion_skills k join companion_private.skills s on s.id = k.skill_id
      where k.companion_id = c and s.author_id is not null and companion_private.skill_live(s)), '[]'),
    'own', coalesce((select jsonb_agg(companion_private.own_skill_json(w) order by w.created_at, w.id)
      from companion_private.own_skills w where w.companion_id = c), '[]'));
end $function$
;
-- called by: companion_api
