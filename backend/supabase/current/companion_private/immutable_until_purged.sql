CREATE OR REPLACE FUNCTION companion_private.immutable_until_purged()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if tg_op = 'UPDATE' and tg_nargs > 1 then
    if to_jsonb(new) = to_jsonb(old) || jsonb_build_object(tg_argv[1], '{}'::jsonb)
      and exists(select 1 from public.companions c where c.id = old.companion_id and c.status = 'DELETED') then return new; end if;
  end if;
  if exists(select 1 from companion_private.account_purges p where p.owner_id = old.owner_id) then
    if tg_op = 'DELETE' and tg_argv[0] = 'DELETE' then return old; end if;
    if tg_op = 'UPDATE' and tg_argv[0] = 'DETAIL' and to_jsonb(new) - 'detail' = to_jsonb(old) - 'detail' then return new; end if;
  end if;
  raise exception 'immutable_relation' using errcode = '55000';
end $function$
;
-- called by: nobody but other functions
