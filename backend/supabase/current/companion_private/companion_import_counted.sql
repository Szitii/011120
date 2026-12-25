CREATE OR REPLACE FUNCTION companion_private.companion_import_counted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'INSERT' then perform companion_private.import_count(new.parser_version, 'MADE');
  elsif new.status = 'APPROVED' and old.status <> 'APPROVED' then perform companion_private.import_count(new.parser_version, 'APPROVED');
  end if;
  return null;
end $function$
;
-- called by: nobody but other functions
