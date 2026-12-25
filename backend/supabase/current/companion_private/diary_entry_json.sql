CREATE OR REPLACE FUNCTION companion_private.diary_entry_json(e companion_private.diary_entries)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('id', e.id, 'companionId', e.companion_id, 'body', e.body, 'writtenAt', e.created_at)
$function$
;
-- called by: nobody but other functions
