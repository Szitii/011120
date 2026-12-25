CREATE OR REPLACE FUNCTION companion_private.import_redact(p_draft jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select case when jsonb_typeof(p_draft->'candidates') = 'array' then jsonb_set(p_draft, '{candidates}',
    coalesce((select jsonb_agg(case when (c->>'approvable')::boolean is true then c else c || '{"value": null}' end order by n)
      from jsonb_array_elements(p_draft->'candidates') with ordinality x(c, n)), '[]'))
  else p_draft end
$function$
;
-- called by: nobody but other functions
