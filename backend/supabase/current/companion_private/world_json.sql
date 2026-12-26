CREATE OR REPLACE FUNCTION companion_private.world_json(w companion_private.world_entries)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('id', w.id, 'keys', to_jsonb(w.keys), 'body', w.body, 'enabled', w.enabled, 'source', w.source,
    'createdAt', w.created_at, 'updatedAt', w.updated_at)
$function$
;
-- called by: nobody but other functions
