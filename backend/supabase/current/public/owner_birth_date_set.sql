CREATE OR REPLACE FUNCTION public.owner_birth_date_set(p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_old date;
begin
  if not companion_private.birth_date_valid(p_date) then raise exception using errcode='22023', message='invalid birth date'; end if;
  perform 1 from public.owners where id = o for no key update;
  select birth_date into v_old from companion_private.owner_birth_dates where owner_id = o;
  if v_old is null then
    insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values (o, p_date, 'OWNER');
  elsif v_old <> p_date then
    raise exception using errcode='55000', message='birth date set';
  end if;
  return companion_private.owner_birth_date_json(o)
    || case when public.owner_age_gate() = 'UNDERAGE' then '{"refused": "UNDERAGE"}'::jsonb else '{}'::jsonb end;
end $function$
;
-- called by: companion_api
