CREATE OR REPLACE FUNCTION companion_private.chat_access_json(r companion_private.chat_access_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', r.id, 'chatId', r.chat_id, 'ownerId', r.owner_id, 'requestedBy', r.requested_by, 'reason', r.reason,
    'status', case when r.status = 'APPROVED' and r.expires_at <= now() then 'EXPIRED' else r.status end,
    'decidedBy', r.decided_by, 'decisionNote', r.decision_note, 'decidedAt', r.decided_at, 'expiresAt', r.expires_at,
    'createdAt', r.created_at, 'members', companion_private.chat_members_json(r.chat_id))
$function$
;
-- called by: nobody but other functions
