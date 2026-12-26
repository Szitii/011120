CREATE OR REPLACE FUNCTION public.world_save(p_companion uuid, p_entry uuid, p_keys text[], p_body text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); -- first, so two requests cannot both count 99
  o uuid := companion_private.chat_owner(); w companion_private.world_entries%rowtype; v_body text := btrim(p_body, E' \t\r\n');
  -- Trimmed, in the order given, without a word that came before in another case.
  v_keys text[] := array(select btrim(x) from unnest(p_keys) with ordinality t(x, i)
    where x is not null and not exists(select 1 from unnest(p_keys) with ordinality e(y, j)
      where j < i and lower(btrim(y)) = lower(btrim(x))) order by i);
begin
  if v_body is null or v_body !~ '\S' or char_length(v_body) > 1000 or p_enabled is null
    or cardinality(v_keys) < 1 or cardinality(v_keys) > 8
    or exists(select 1 from unnest(v_keys) k where k = '' or char_length(k) > 40 or k ~ '[[:cntrl:]]') then
    raise exception using errcode='22023', message='invalid world entry';
  end if;
  if p_entry is null then
    select * into w from companion_private.world_entries where companion_id = c and body = v_body and keys = v_keys limit 1;
    if found then return companion_private.world_json(w); end if;
    if (select count(*) from companion_private.world_entries where companion_id = c) >= 100 then
      raise exception using errcode='55000', message='world entry limit reached';
    end if;
    insert into companion_private.world_entries(companion_id, keys, body, enabled, source)
      values (c, v_keys, v_body, p_enabled, 'OWNER') returning * into w;
  else
    update companion_private.world_entries set keys = v_keys, body = v_body, enabled = p_enabled, updated_at = now()
      where id = p_entry and companion_id = c returning * into w;
    if not found then raise exception using errcode='P0001', message='world entry not found'; end if;
  end if;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'WORLD_ENTRY_SAVE', 'WORLD_ENTRY', w.id);
  return companion_private.world_json(w);
end $function$
;
-- called by: companion_api
