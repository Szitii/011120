CREATE OR REPLACE FUNCTION companion_admin.tool_server_set(p_id uuid, p_key text, p_title text, p_summary text, p_url text, p_token_help text, p_read_tools text[], p_confirm_tools text[], p_position integer, p_enabled boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); v_before jsonb;
begin
  select to_jsonb(s) - 'id' - 'updated_at' into v_before from companion_private.tool_servers s where s.id = p_id for update;
  if p_id is not null and v_before is null then raise exception using errcode='P0001', message='tool server not found'; end if;
  if v_before->>'url' <> btrim(p_url) and exists(select 1 from companion_private.companion_tools k where k.server_id = p_id) then
    raise exception using errcode='55000', message='tool server address in use';
  end if;
  insert into companion_private.tool_servers as s (id, key, title, summary, url, token_help, read_tools, confirm_tools, position, enabled)
    values (v_id, btrim(p_key), btrim(p_title), btrim(p_summary), btrim(p_url), btrim(p_token_help, E' \t\r\n'),
      coalesce(p_read_tools, '{}'), coalesce(p_confirm_tools, '{}'), coalesce(p_position, 0), coalesce(p_enabled, true))
    on conflict (id) do update set key = excluded.key, title = excluded.title, summary = excluded.summary, url = excluded.url,
      token_help = excluded.token_help, read_tools = excluded.read_tools, confirm_tools = excluded.confirm_tools,
      position = excluded.position, enabled = excluded.enabled, updated_at = now();
  perform companion_private.admin_note('TOOL_SERVER_SET', 'TOOL_SERVER', v_id::text, null, p_reason,
    jsonb_build_object('before', v_before, 'key', btrim(p_key), 'url', btrim(p_url), 'readTools', to_jsonb(coalesce(p_read_tools, '{}')),
      'confirmTools', to_jsonb(coalesce(p_confirm_tools, '{}')), 'enabled', coalesce(p_enabled, true)));
end $function$
;
-- called by: companion_admin
