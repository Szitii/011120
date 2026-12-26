CREATE OR REPLACE FUNCTION companion_private.birth_date_valid(p_date date)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select p_date is not null and p_date >= date '1900-01-01' and p_date <= (now() at time zone 'Asia/Shanghai')::date
$function$
;
-- called by: nobody but other functions
