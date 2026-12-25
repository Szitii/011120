CREATE OR REPLACE FUNCTION companion_admin.content_remove(p_type text, p_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_body text; v_actor uuid;
begin
  if p_type = 'POST' then
    select body, actor_id into v_body, v_actor from public.community_posts where id = p_id and deleted_at is null for update;
  elsif p_type = 'COMMENT' then
    select body, actor_id into v_body, v_actor from public.community_comments where id = p_id and deleted_at is null for update;
  else
    raise exception using errcode='22023', message='invalid content type';
  end if;
  if v_actor is null then raise exception using errcode='P0001', message='content not found or already deleted'; end if;
  if p_type = 'POST' then
    update public.community_posts set deleted_at = now(), body = companion_private.admin_removed_text() where id = p_id;
  else
    update public.community_comments set deleted_at = now(), body = companion_private.admin_removed_text() where id = p_id;
  end if;
  perform companion_private.admin_note('REMOVE_' || p_type, p_type, p_id::text,
    (select owner_id from public.community_actors where id = v_actor), p_reason, jsonb_build_object('body', v_body));
  return jsonb_build_object('removed', true);
end $function$
;
-- called by: companion_admin, companion_support
