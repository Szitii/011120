CREATE OR REPLACE FUNCTION companion_admin.picture_review(p_name text, p_fine boolean, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare x companion_private.public_pictures%rowtype;
begin
  perform companion_private.admin_reason(p_reason);
  if p_fine is null then raise exception using errcode='22023', message='fine must be true or false'; end if;
  -- One operator at a time per picture: "fine" said while it is being taken down must not undo the record of that.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || p_name, 0));
  select * into x from companion_private.public_pictures where object_name = p_name;
  if not found then raise exception using errcode='P0001', message='image not found'; end if;
  if not p_fine then
    update companion_private.post_media set review_status = 'REMOVED' where object_name = p_name;
    if x.post_id is null then
      update public.owners set avatar_url = null where avatar_url = 'upload:' || substr(p_name, 8);
      -- Not of a deleted one: what it had stays until somebody empties it (0144).
      update public.companions set avatar = null, updated_at = now() where avatar = 'upload:' || substr(p_name, 8) and status <> 'DELETED';
    end if;
  end if;
  insert into companion_private.picture_reviews(object_name, owner_id, post_id, companion_id, outcome)
    values (p_name, x.owner_id, x.post_id, x.companion_id, case when p_fine then 'FINE' else 'REMOVED' end)
    on conflict (object_name) do update set owner_id = excluded.owner_id, post_id = excluded.post_id, companion_id = excluded.companion_id,
      outcome = excluded.outcome, reviewed_by = excluded.reviewed_by, reviewed_at = now();
  perform companion_private.admin_note(case when p_fine then 'PASS_IMAGE' else 'REMOVE_IMAGE' end, 'IMAGE', p_name, x.owner_id, p_reason,
    jsonb_strip_nulls(jsonb_build_object('post', x.post_id, 'companion', x.companion_id)));
  return jsonb_build_object('outcome', case when p_fine then 'FINE' else 'REMOVED' end);
end $function$
;
-- called by: companion_admin, companion_support
