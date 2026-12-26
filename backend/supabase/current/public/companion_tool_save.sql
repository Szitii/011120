CREATE OR REPLACE FUNCTION public.companion_tool_save(p_companion uuid, p_server uuid, p_secret text, p_hint text, p_tools jsonb, p_url text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  perform 1 from companion_private.tool_servers where id = p_server and enabled and url = coalesce(p_url, url) for share; -- (tool_server_set waits)
  if not found or not companion_private.feature_on('COMPANION_TOOLS') then
    raise exception using errcode='P0001', message='tool server not found';
  end if;
  if not exists(select 1 from companion_private.companion_tools where companion_id = c and server_id = p_server)
    and (select count(*) from companion_private.companion_tools where companion_id = c) >= 3 then
    raise exception using errcode='55000', message='tool server limit reached';
  end if;
  insert into companion_private.companion_tools as k (companion_id, server_id, secret, secret_hint, tools)
    values (c, p_server, p_secret, p_hint, p_tools)
    on conflict (companion_id, server_id) do update set secret = excluded.secret, secret_hint = excluded.secret_hint,
      tools = excluded.tools, listed_at = now();
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'TOOL_CONNECT', 'TOOL_SERVER', p_server);
  return public.companion_tool_list(c);
end $function$
;
-- called by: companion_api
