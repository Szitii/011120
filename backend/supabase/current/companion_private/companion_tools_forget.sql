CREATE OR REPLACE FUNCTION companion_private.companion_tools_forget()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_table_name = 'companions' then
    delete from companion_private.companion_tools where companion_id = new.id;
  else
    delete from companion_private.companion_tools k using public.companions c where c.id = k.companion_id and c.owner_id = new.id;
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
