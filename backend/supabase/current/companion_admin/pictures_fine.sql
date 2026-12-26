CREATE OR REPLACE FUNCTION companion_admin.pictures_fine(p_names text[], p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_reason text := companion_private.admin_reason(p_reason); v_name text; v_done text[];
begin
  if p_names is null or coalesce(array_length(p_names, 1), 0) not between 1 and 24 or array_position(p_names, null) is not null then
    raise exception using errcode='22023', message='1 to 24 pictures';
  end if;
  -- The locks picture_review takes, always in the same order: two operators with the same page wait for each other.
  for v_name in select distinct n from unnest(p_names) n order by n loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || v_name, 0));
  end loop;
  with fine as (
    insert into companion_private.picture_reviews(object_name, owner_id, post_id, companion_id, outcome)
      select w.object_name, w.owner_id, w.post_id, w.companion_id, 'FINE' from companion_private.pictures_waiting w where w.object_name = any(p_names)
      on conflict (object_name) do update set owner_id = excluded.owner_id, post_id = excluded.post_id, companion_id = excluded.companion_id,
        outcome = excluded.outcome, reviewed_by = excluded.reviewed_by, reviewed_at = now()
      returning object_name)
  select array_agg(object_name order by object_name) into v_done from fine;
  if v_done is null then raise exception using errcode='P0001', message='image not found'; end if;
  perform companion_private.admin_note('PASS_IMAGE', 'IMAGE', array_length(v_done, 1) || ' 张', null, v_reason, jsonb_build_object('names', to_jsonb(v_done)));
  return jsonb_build_object('fine', array_length(v_done, 1));
end $function$
;
-- called by: companion_admin, companion_support
