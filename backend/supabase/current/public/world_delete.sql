CREATE OR REPLACE FUNCTION public.world_delete(p_companion uuid, p_entry uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  delete from companion_private.world_entries where id = p_entry and companion_id = c;
  if not found then raise exception using errcode='P0001', message='world entry not found'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'WORLD_ENTRY_DELETE', 'WORLD_ENTRY', p_entry);
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
