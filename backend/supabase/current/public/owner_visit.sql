CREATE OR REPLACE FUNCTION public.owner_visit()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
begin
  -- Almost every request ends here, with nothing written and nothing locked.
  if exists(select 1 from companion_private.owner_visits where owner_id = o and last_at > now() - interval '1 hour')
      or current_setting('transaction_read_only') = 'on' then return false; end if;
  insert into companion_private.owner_visits(owner_id) values (o) on conflict (owner_id) do update set last_at = now();
  return true;
end $function$
;
-- called by: companion_api
