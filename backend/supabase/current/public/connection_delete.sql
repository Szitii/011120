CREATE OR REPLACE FUNCTION public.connection_delete(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  delete from companion_private.companion_connections where companion_id = c;
  if found then
    insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
      values (o, c, 'OWNER', o, 'CONNECTION_DELETE', 'COMPANION', c);
  end if;
  return companion_private.connection_json(c);
end $function$
;
-- called by: companion_api
