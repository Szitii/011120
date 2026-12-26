CREATE OR REPLACE FUNCTION companion_admin.closed_account_clear(p_owner uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform companion_private.data_need('CLEAR');
  perform 1 from public.owners where id = p_owner and status = 'DELETED' for update;
  if not found then raise exception using errcode='P0001', message='closed account not found'; end if;
  insert into companion_private.account_purges(owner_id) values (p_owner) on conflict do nothing;
  if not found then raise exception using errcode='55000', message='already decided'; end if;
  perform companion_private.admin_note('CLEAR_CLOSED_ACCOUNT', 'OWNER', p_owner::text, p_owner, p_reason);
end $function$
;
-- called by: companion_admin, companion_support
