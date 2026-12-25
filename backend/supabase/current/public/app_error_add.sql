CREATE OR REPLACE FUNCTION public.app_error_add(p_group text, p_fatal boolean, p_message text, p_stack text, p_screen text, p_app_version text, p_platform text, p_os_version text, p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner();
  v_at timestamptz := greatest(least(coalesce(p_at, now()), now()), now() - interval '30 days');
begin
  delete from companion_private.app_errors where created_at < now() - interval '30 days';
  -- One at a time per Owner, so that reports sent together cannot pass the limit together.
  perform 1 from public.owners where id = o for no key update;
  if exists(select 1 from companion_private.app_errors where owner_id = o and group_hash = p_group and occurred_at = v_at) then
    return true;
  end if;
  if (select count(*) from companion_private.app_errors where owner_id = o and created_at > now() - interval '1 day') >= 30 then
    return false;
  end if;
  insert into companion_private.app_errors(owner_id, group_hash, fatal, message, stack, screen, app_version, platform, os_version, occurred_at)
    values (o, p_group, p_fatal, p_message, p_stack, p_screen, p_app_version, p_platform, p_os_version, v_at);
  return true;
end $function$
;
-- called by: companion_api
