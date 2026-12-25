CREATE OR REPLACE FUNCTION companion_private.skill_live(s companion_private.skills)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select s.enabled and s.status = 'APPROVED'
    and (s.author_id is null or exists(select 1 from public.owners w where w.id = s.author_id and w.status = 'ACTIVE'))
$function$
;
-- called by: nobody but other functions
