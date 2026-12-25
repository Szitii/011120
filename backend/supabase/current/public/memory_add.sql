CREATE OR REPLACE FUNCTION public.memory_add(p_companion uuid, p_body text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); -- first, so two requests cannot both count 199
  m companion_private.companion_memories%rowtype; v_body text := btrim(p_body); o uuid := companion_private.chat_owner();
begin
  if v_body is null or v_body !~ '\S' or char_length(v_body) > 500 or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception using errcode='22023', message='invalid memory';
  end if;
  select * into m from companion_private.companion_memories where companion_id = c and key_hash = p_key;
  if found then
    if m.body <> v_body then raise exception using errcode='23505', message='idempotency conflict'; end if;
    return companion_private.memory_json(m);
  end if;
  if (select count(*) from companion_private.companion_memories where companion_id = c) >= 200 then
    raise exception using errcode='55000', message='memory limit reached';
  end if;
  insert into companion_private.companion_memories(companion_id, body, source, key_hash) values (c, v_body, 'OWNER', p_key) returning * into m;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'MEMORY_ADD', 'MEMORY', m.id);
  return companion_private.memory_json(m);
end $function$
;
-- called by: companion_api
