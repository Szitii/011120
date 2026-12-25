CREATE OR REPLACE FUNCTION companion_private.owner_notice_json(i life_event_inbox)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_strip_nulls(jsonb_build_object('id', i.id, 'kind', i.kind, 'lifeEventId', i.life_event_id,
    'companionId', i.companion_id, 'title', i.title, 'createdAt', i.created_at, 'readAt', i.read_at,
    'linkedObject', jsonb_build_object('type', i.kind, 'id', coalesce(i.target_id, i.life_event_id))))
$function$
;
-- called by: nobody but other functions
