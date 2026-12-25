CREATE OR REPLACE FUNCTION companion_private.import_forget(p_import uuid)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  update companion_private.companion_imports i set normalized_draft = jsonb_set(i.normalized_draft, '{candidates}',
      coalesce((select jsonb_agg(c - 'value' order by n) from jsonb_array_elements(i.normalized_draft->'candidates') with ordinality x(c, n)), '[]'))
    where i.id = p_import and jsonb_typeof(i.normalized_draft->'candidates') = 'array';
  update companion_private.import_findings f set safe_preview = null where f.import_id = p_import and f.safe_preview is not null;
$function$
;
-- called by: nobody but other functions
