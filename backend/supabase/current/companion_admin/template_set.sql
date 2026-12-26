CREATE OR REPLACE FUNCTION companion_admin.template_set(p_id uuid, p_title text, p_summary text, p_name text, p_description text, p_personality text, p_example text, p_position integer, p_enabled boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); v_before jsonb;
begin
  select to_jsonb(t) - 'id' - 'updated_at' into v_before from companion_private.persona_templates t where t.id = p_id for update;
  if p_id is not null and v_before is null then raise exception using errcode='P0001', message='template not found'; end if;
  insert into companion_private.persona_templates as t (id, title, summary, name, description, personality, example, position, enabled)
    values (v_id, btrim(p_title), btrim(p_summary), btrim(p_name), btrim(p_description, E' \t\r\n'), btrim(coalesce(p_personality, ''), E' \t\r\n'),
      btrim(coalesce(p_example, ''), E' \t\r\n'), coalesce(p_position, 0), coalesce(p_enabled, true))
    on conflict (id) do update set title = excluded.title, summary = excluded.summary, name = excluded.name, description = excluded.description,
      personality = excluded.personality, example = excluded.example, position = excluded.position, enabled = excluded.enabled, updated_at = now();
  perform companion_private.admin_note('TEMPLATE_SET', 'TEMPLATE', v_id::text, null, p_reason,
    jsonb_build_object('before', v_before, 'title', btrim(p_title), 'enabled', coalesce(p_enabled, true)));
end $function$
;
-- called by: companion_admin
