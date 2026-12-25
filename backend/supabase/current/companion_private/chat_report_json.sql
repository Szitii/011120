CREATE OR REPLACE FUNCTION companion_private.chat_report_json(r companion_private.chat_reports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
    'chatId', r.chat_id, 'messages', r.messages, 'connections', r.connections, 'status', r.status, 'resolution', r.resolution,
    'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at,
    'owner', (select jsonb_build_object('id', o.id, 'displayName', o.display_name, 'status', o.status) from public.owners o where o.id = r.owner_id))
$function$
;
-- called by: nobody but other functions
