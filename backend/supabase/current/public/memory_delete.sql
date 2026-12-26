CREATE OR REPLACE FUNCTION public.memory_delete(p_companion uuid, p_memory uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
begin
  delete from companion_private.companion_memories where id = p_memory and companion_id = c;
  if not found then raise exception using errcode='P0001', message='memory not found'; end if;
  perform companion_private.summary_forget(c, '-infinity');
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'MEMORY_DELETE', 'MEMORY', p_memory);
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
