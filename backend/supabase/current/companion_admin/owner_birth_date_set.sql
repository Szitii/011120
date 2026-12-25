CREATE OR REPLACE FUNCTION companion_admin.owner_birth_date_set(p_owner uuid, p_date date, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.owners%rowtype; v_old date;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if p_date is not null and not companion_private.birth_date_valid(p_date) then
    raise exception using errcode='22023', message='invalid birth date';
  end if;
  select * into o from public.owners where id = p_owner for update;
  if not found then raise exception using errcode='P0001', message='owner not found'; end if;
  if o.status = 'DELETED' then raise exception using errcode='55000', message='owner is deleted'; end if;
  select birth_date into v_old from companion_private.owner_birth_dates where owner_id = o.id;
  if p_date is null then
    delete from companion_private.owner_birth_dates where owner_id = o.id;
  else
    insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values (o.id, p_date, 'OPERATOR')
      on conflict (owner_id) do update set birth_date = excluded.birth_date, set_by = 'OPERATOR', updated_at = now();
  end if;
  perform companion_private.admin_note('SET_BIRTH_DATE', 'OWNER', o.id::text, o.id, p_reason,
    jsonb_build_object('from', v_old, 'to', p_date));
  return companion_private.owner_birth_date_json(o.id);
end $function$
;
-- called by: companion_admin
