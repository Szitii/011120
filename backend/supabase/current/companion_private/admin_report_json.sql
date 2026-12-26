CREATE OR REPLACE FUNCTION companion_private.admin_report_json(r companion_private.community_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
          'targetType', r.target_type, 'targetId', r.target_id, 'evidence', r.evidence, 'status', r.status,
          'resolution', r.resolution, 'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at,
          'reporter', companion_private.admin_actor_json(r.actor_id),
          'target', companion_private.admin_actor_json(r.target_actor_id),
          -- Whether the reported post or comment can still be seen (null for a reported account).
          'live', case r.target_type
            when 'POST' then exists(select 1 from public.community_posts p where p.id = r.target_id and p.deleted_at is null)
            when 'COMMENT' then exists(select 1 from public.community_comments c where c.id = r.target_id and c.deleted_at is null) end,
          'others', (select count(*) from companion_private.community_reports x where x.target_type = r.target_type
            and x.target_id = r.target_id and x.status = 'SUBMITTED' and x.id <> r.id),
          'media', companion_private.report_media_json(r.id))
$function$
;
-- called by: nobody but other functions
