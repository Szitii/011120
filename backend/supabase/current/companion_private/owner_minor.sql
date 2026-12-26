CREATE OR REPLACE FUNCTION companion_private.owner_minor(p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select extract(year from age((now() at time zone 'Asia/Shanghai')::date, b.birth_date)) < 18
    from companion_private.owner_birth_dates b where b.owner_id = p_owner), false)
$function$
;
-- called by: nobody but other functions
