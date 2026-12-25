CREATE OR REPLACE FUNCTION companion_private.day_json(d companion_private.companion_days)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', d.id, 'kind', d.kind, 'title', d.title, 'date', d.day, 'endedOn', d.ended_on, 'createdAt', d.created_at)
$function$
;
-- called by: nobody but other functions
