CREATE OR REPLACE FUNCTION companion_admin.kit()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'templates', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'summary', t.summary, 'name', t.name,
        'description', t.description, 'personality', t.personality, 'example', t.example, 'position', t.position,
        'enabled', t.enabled, 'updatedAt', t.updated_at) order by t.position, t.title, t.id)
      from companion_private.persona_templates t), '[]'),
    'skills', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
        'position', s.position, 'enabled', s.enabled, 'updatedAt', s.updated_at, 'tool', s.tool,
        'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id)) order by s.position, s.title, s.id)
      from companion_private.skills s where s.author_id is null), '[]'),
    'shared', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'summary', s.summary, 'body', s.body,
        'status', s.status, 'note', s.review_note, 'authorId', s.author_id,
        'authorStatus', (select w.status from public.owners w where w.id = s.author_id),
        'author', (select companion_private.community_actor_json(a.id)->>'displayName' from public.community_actors a
          where a.owner_id = s.author_id and a.kind = 'HUMAN'),
        'createdAt', s.created_at, 'reviewedAt', s.reviewed_at,
        'usedBy', (select count(*) from companion_private.companion_skills k where k.skill_id = s.id),
        'reports', coalesce((select jsonb_agg(jsonb_build_object('reason', r.reason, 'details', r.details, 'at', r.created_at) order by r.created_at, r.owner_id)
          from companion_private.skill_reports r where r.skill_id = s.id), '[]')) order by s.place)
      from (select x.*, row_number() over (order by (x.status = 'PENDING') desc,
            exists(select 1 from companion_private.skill_reports r where r.skill_id = x.id) desc,
            case when x.status = 'PENDING' then x.created_at end asc, coalesce(x.reviewed_at, x.created_at) desc, x.id) as place
          from companion_private.skills x where x.author_id is not null and ((select companion_private.data_level()) <> 'NONE'
              or not exists(select 1 from public.owners z where z.id = x.author_id and z.status = 'DELETED'))) s
      where s.place <= 300), '[]'),
    'ownSkills', (select count(*) from companion_private.own_skills))
$function$
;
-- called by: companion_admin
