CREATE OR REPLACE FUNCTION companion_admin.skill_set(p_id uuid, p_title text, p_summary text, p_body text, p_position integer, p_enabled boolean, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id uuid := coalesce(p_id, gen_random_uuid()); v_before jsonb;
begin
  select to_jsonb(s) - '{id,updated_at,author_id,status,review_note,created_at,reviewed_at}'::text[] into v_before
    from companion_private.skills s where s.id = p_id and s.author_id is null for update;
  if p_id is not null and v_before is null then raise exception using errcode='P0001', message='skill not found'; end if;
  -- Back on the shelf: the Companions that had it on have it on again, except those that filled
  -- their five places in the meantime (they would have six). For them it is off, like any other.
  if coalesce(p_enabled, true) and (v_before->>'enabled') = 'false' then
    delete from companion_private.companion_skills k where k.skill_id = p_id and companion_private.skills_on(k.companion_id) >= 5;
  end if;
  insert into companion_private.skills as s (id, title, summary, body, position, enabled)
    values (v_id, btrim(p_title), btrim(p_summary), btrim(p_body, E' \t\r\n'), coalesce(p_position, 0), coalesce(p_enabled, true))
    on conflict (id) do update set title = excluded.title, summary = excluded.summary, body = excluded.body,
      position = excluded.position, enabled = excluded.enabled, updated_at = now();
  perform companion_private.admin_note('SKILL_SET', 'SKILL', v_id::text, null, p_reason,
    jsonb_build_object('before', v_before, 'title', btrim(p_title), 'body', btrim(p_body, E' \t\r\n'), 'enabled', coalesce(p_enabled, true)));
end $function$
;
-- called by: companion_admin
