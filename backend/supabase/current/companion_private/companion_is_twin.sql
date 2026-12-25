CREATE OR REPLACE FUNCTION companion_private.companion_is_twin(p_companion uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from companion_private.companion_imports i
    where i.companion_id = p_companion and i.status = 'APPROVED' and i.parser_version like 'chat-log/%')
$function$
;
-- called by: nobody but other functions
