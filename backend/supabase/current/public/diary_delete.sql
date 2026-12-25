CREATE OR REPLACE FUNCTION public.diary_delete(p_companion uuid, p_entry uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e companion_private.diary_entries%rowtype; o uuid := companion_private.chat_owner();
begin
  e := companion_private.diary_entry_for(p_entry);
  if e.id is null or e.companion_id <> p_companion or e.status <> 'DONE' then
    raise exception using errcode='P0001', message='diary entry not found';
  end if;
  update companion_private.diary_entries set status = 'DELETED', body = null where id = e.id;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, e.companion_id, 'OWNER', o, 'DIARY_DELETE', 'DIARY_ENTRY', e.id);
  return jsonb_build_object('deleted', true);
end $function$
;
-- called by: companion_api
