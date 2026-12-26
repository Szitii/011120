CREATE OR REPLACE FUNCTION companion_admin.closed_account_keep(p_owner uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform companion_private.data_need('CLEAR');
  -- The lock account_purge_step takes: it either has begun, or finds the decision gone.
  perform 1 from public.owners where id = p_owner for update;
  delete from companion_private.account_purges where owner_id = p_owner and started_at is null;
  if not found then raise exception using errcode='55000', message='nothing waiting to be taken back'; end if;
  perform companion_private.admin_note('KEEP_CLOSED_ACCOUNT', 'OWNER', p_owner::text, p_owner, p_reason);
end $function$
;
-- called by: companion_admin, companion_support
