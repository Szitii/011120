CREATE OR REPLACE FUNCTION companion_admin.owner_suspend(p_owner uuid, p_suspend boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o public.owners%rowtype; v_to text;
begin
  if p_suspend is null then raise exception using errcode='22023', message='suspend must be true or false'; end if;
  select * into o from public.owners where id = p_owner for no key update;
  if not found then raise exception using errcode='P0001', message='owner not found'; end if;
  if o.status = 'DELETED' then raise exception using errcode='55000', message='owner is deleted'; end if;
  if p_suspend = (o.status = 'SUSPENDED') then
    raise exception using errcode='55000', message=case when p_suspend then 'already suspended' else 'not suspended' end;
  end if;
  v_to := case when p_suspend then 'SUSPENDED' else 'ACTIVE' end;
  update public.owners set status = v_to, updated_at = now() where id = o.id;
  perform companion_private.admin_note(case when p_suspend then 'SUSPEND_OWNER' else 'RESTORE_OWNER' end, 'OWNER', o.id::text,
    o.id, p_reason);
  return jsonb_build_object('status', v_to);
end $function$
;
-- called by: companion_admin, companion_support
