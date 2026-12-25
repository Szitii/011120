CREATE OR REPLACE FUNCTION companion_private.companion_left(c companions)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select c.status = 'DELETED' and (exists(select 1 from companion_private.companion_faces(c.id))
    or exists(select 1 from public.companion_identities i where i.companion_id = c.id and i.identity_document <> '{}')
    or exists(select 1 from public.social_personas p where p.companion_id = c.id and p.public_document <> '{}')
    or exists(select 1 from companion_private.companion_imports i where i.companion_id = c.id and companion_private.import_words(i)))
$function$
;
-- called by: nobody but other functions
