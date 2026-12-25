CREATE OR REPLACE FUNCTION public.claim_owner()
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := (select auth.uid()); owner_id uuid; owner_status text;
begin
  if uid is null then raise exception using errcode='42501', message='authentication required'; end if;
  select id, status into owner_id, owner_status from public.owners where auth_user_id = uid;
  if not found then
    insert into public.owners(auth_user_id) values (uid) on conflict (auth_user_id) do nothing;
    select id, status into owner_id, owner_status from public.owners where auth_user_id = uid;
  end if;
  return case when owner_status = 'ACTIVE' then owner_id end;
end $function$
;
-- called by: companion_api
