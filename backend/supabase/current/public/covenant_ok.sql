CREATE OR REPLACE FUNCTION public.covenant_ok()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select not companion_private.feature_on('COVENANT_REQUIRED') or exists(select 1 from companion_private.covenant_acceptances
    where owner_id = companion_private.chat_owner() and version = (select max(version) from companion_private.covenant_versions))
$function$
;
-- called by: companion_api
