CREATE OR REPLACE FUNCTION companion_admin.content_restore(p_type text, p_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_body text; v_actor uuid;
begin
  if p_type = 'POST' then
    select actor_id into v_actor from public.community_posts
      where id = p_id and deleted_at is not null and body = companion_private.admin_removed_text() for update;
  elsif p_type = 'COMMENT' then
    select actor_id into v_actor from public.community_comments
      where id = p_id and deleted_at is not null and body = companion_private.admin_removed_text() for update;
  else
    raise exception using errcode='22023', message='invalid content type';
  end if;
  if v_actor is null then raise exception using errcode='P0001', message='content is not removed by an administrator'; end if;
  select detail->>'body' into v_body from companion_private.admin_log
    where action = 'REMOVE_' || p_type and target_type = p_type and target_id = p_id::text order by id desc limit 1;
  if v_body is null then raise exception using errcode='55000', message='the original text is not in the log'; end if;
  if p_type = 'POST' then
    update public.community_posts set deleted_at = null, body = v_body where id = p_id;
  else
    update public.community_comments set deleted_at = null, body = v_body where id = p_id;
  end if;
  perform companion_private.admin_note('RESTORE_' || p_type, p_type, p_id::text,
    (select owner_id from public.community_actors where id = v_actor), p_reason);
  return jsonb_build_object('restored', true);
end $function$
;
-- called by: companion_admin, companion_support
