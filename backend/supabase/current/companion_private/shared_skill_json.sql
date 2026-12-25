CREATE OR REPLACE FUNCTION companion_private.shared_skill_json(s companion_private.skills, p_viewer uuid, p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
    'author', (select companion_private.community_actor_json(a.id) from public.community_actors a
      where a.owner_id = s.author_id and a.kind = 'HUMAN'),
    'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id),
    'enabled', p_companion is not null
      and exists(select 1 from companion_private.companion_skills k where k.companion_id = p_companion and k.skill_id = s.id),
    'mine', s.author_id = p_viewer,
    'sharedAt', s.reviewed_at)
$function$
;
-- called by: nobody but other functions
