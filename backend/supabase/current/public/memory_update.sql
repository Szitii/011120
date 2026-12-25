CREATE OR REPLACE FUNCTION public.memory_update(p_companion uuid, p_memory uuid, p_body text, p_important boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
  m companion_private.companion_memories%rowtype; v_body text := btrim(p_body);
begin
  if (p_body is null and p_important is null) or v_body !~ '\S' or char_length(v_body) > 500 then
    raise exception using errcode='22023', message='invalid memory';
  end if;
  update companion_private.companion_memories x set body = coalesce(v_body, x.body),
    source = case when v_body <> x.body then 'OWNER' else x.source end,
    import_id = case when v_body <> x.body then null else x.import_id end,
    importance = case when p_important then 3 when p_important is null then x.importance else least(x.importance, 2) end
    where x.id = p_memory and x.companion_id = c returning x.* into m;
  if not found then raise exception using errcode='P0001', message='memory not found'; end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'MEMORY_UPDATE', 'MEMORY', m.id);
  return companion_private.memory_json(m);
end $function$
;
-- called by: companion_api
