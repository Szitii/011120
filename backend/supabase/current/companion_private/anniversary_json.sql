CREATE OR REPLACE FUNCTION companion_private.anniversary_json(s companion_private.anniversaries)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('companionId', s.companion_id, 'startDate', to_char(s.start_date, 'YYYY-MM-DD'),
    'timeZone', s.time_zone, 'revision', s.revision, 'updatedAt', s.updated_at)
$function$
;
-- called by: nobody but other functions
