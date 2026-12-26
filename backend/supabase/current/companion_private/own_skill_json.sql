CREATE OR REPLACE FUNCTION companion_private.own_skill_json(s companion_private.own_skills)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('id', s.id, 'title', s.title, 'body', s.body, 'enabled', s.enabled, 'createdAt', s.created_at, 'updatedAt', s.updated_at)
$function$
;
-- called by: nobody but other functions
