CREATE OR REPLACE FUNCTION companion_private.companion_limit_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform 1 from public.owners where id = new.owner_id for no key update;
  if (select count(*) from public.companions where owner_id = new.owner_id and status <> 'DELETED') >= 10 then
    raise exception using errcode='55000', message='companion limit reached';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
