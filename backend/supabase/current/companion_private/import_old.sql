CREATE OR REPLACE FUNCTION companion_private.import_old(i companion_private.companion_imports)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select companion_private.import_words(i) and (i.status <> 'REVIEWABLE' or i.created_at < now() - interval '7 days')
    and not exists(select 1 from public.owners o where o.id = i.owner_id and o.status = 'DELETED')
    and not exists(select 1 from public.companions c where c.id = i.companion_id and c.status = 'DELETED')
$function$
;
-- called by: nobody but other functions
