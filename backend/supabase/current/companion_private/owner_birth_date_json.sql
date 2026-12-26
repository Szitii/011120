CREATE OR REPLACE FUNCTION companion_private.owner_birth_date_json(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('birthDate', (select to_char(birth_date, 'YYYY-MM-DD') from companion_private.owner_birth_dates where owner_id = p_owner),
    'minor', companion_private.owner_minor(p_owner))
$function$
;
-- called by: nobody but other functions
