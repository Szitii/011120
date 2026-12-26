CREATE OR REPLACE FUNCTION companion_private.memory_json(m companion_private.companion_memories)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('id', m.id, 'body', m.body, 'source', m.source, 'createdAt', m.created_at, 'important', m.importance = 3)
$function$
;
-- called by: nobody but other functions
