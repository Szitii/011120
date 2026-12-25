CREATE OR REPLACE FUNCTION companion_private.reject_immutable_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  raise exception 'immutable_relation' using errcode = '55000';
end;
$function$
;
-- called by: nobody but other functions
