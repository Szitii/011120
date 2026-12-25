CREATE OR REPLACE FUNCTION companion_private.dm_report_json(r companion_private.dm_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
    'conversationId', r.conversation_id, 'messageId', r.message_id,
    'message', r.message || jsonb_build_object('share', companion_private.dm_shared_json(r.message->'share')),
    'reporter', companion_private.dm_report_person(r.reporter_id), 'reported', companion_private.dm_report_person(r.reported_id),
    'status', r.status, 'resolution', r.resolution, 'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at)
$function$
;
-- called by: nobody but other functions
