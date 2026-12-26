CREATE OR REPLACE FUNCTION companion_private.twin_approval_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not companion_private.feature_on('CHAT_LOG_TWIN') then raise exception using errcode='55000', message='feature off'; end if;
  if not exists(select 1 from companion_private.chat_log_consents where import_id = new.id) then
    raise exception using errcode='55000', message='twin consent missing';
  end if;
  if exists(select 1 from public.social_twins where companion_id = new.companion_id) then
    raise exception using errcode='55000', message='twin stays private';
  end if;
  return new;
end $function$
;
-- called by: nobody but other functions
