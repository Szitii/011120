CREATE OR REPLACE FUNCTION public.owner_age_gate()
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when not companion_private.feature_on('ADULTS_ONLY') then null
    when b.owner_id is null then 'BIRTH_DATE_REQUIRED'
    when companion_private.owner_minor(o.id) then 'UNDERAGE' end
  from public.owners o left join companion_private.owner_birth_dates b on b.owner_id = o.id
  where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE'
$function$
;
-- called by: companion_api
