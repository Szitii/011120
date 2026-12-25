CREATE OR REPLACE FUNCTION companion_private.diary_settings_json(s companion_private.diary_settings)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('frequency', s.frequency, 'autoWrite', s.auto_write, 'revision', s.revision)
$function$
;
-- called by: nobody but other functions
