CREATE OR REPLACE FUNCTION companion_private.shared_skill_mine_json(s companion_private.skills)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body, 'status', s.status, 'note', s.review_note,
    'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id),
    'createdAt', s.created_at, 'reviewedAt', s.reviewed_at)
$function$
;
-- called by: nobody but other functions
