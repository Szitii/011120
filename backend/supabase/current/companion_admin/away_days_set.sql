CREATE OR REPLACE FUNCTION companion_admin.away_days_set(p_days integer, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare q companion_private.chat_quota%rowtype;
begin
  select * into q from companion_private.chat_quota for update;
  update companion_private.chat_quota set away_days = p_days, updated_at = now();
  perform companion_private.admin_note('AWAY_DAYS', 'CHAT_QUOTA', 'away', null, p_reason,
    jsonb_build_object('days', p_days, 'before', q.away_days));
end $function$
;
-- called by: companion_admin
