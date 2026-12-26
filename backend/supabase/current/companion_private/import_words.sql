CREATE OR REPLACE FUNCTION companion_private.import_words(i companion_private.companion_imports)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select i.from_before and (jsonb_path_exists(i.normalized_draft, '$.candidates[*].value')
    or exists(select 1 from companion_private.import_findings f where f.import_id = i.id and f.safe_preview is not null))
$function$
;
-- called by: nobody but other functions
