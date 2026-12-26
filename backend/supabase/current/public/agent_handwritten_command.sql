CREATE OR REPLACE FUNCTION public.agent_handwritten_command(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb; v_item uuid;
begin
  if p_action is null or p_action not in ('POST', 'COMMENT') then raise exception using errcode='22023', message='invalid agent command'; end if;
  result := companion_private.agent_command_mode(p_kind, p_id, p_action, p_target, p_body, p_key, p_hash, p_mode);
  if result->>'status' = 'DRAFT' then
    update companion_private.agent_drafts set by_hand = true where id = (result->>'draftId')::uuid and created_at = now();
  elsif result->>'status' = 'PUBLISHED' then
    v_item := (result->'item'->>'id')::uuid;
    if p_action = 'POST' then update public.community_posts set source = 'OWNER_PROXY' where id = v_item and created_at = now();
    else update public.community_comments set source = 'OWNER_PROXY' where id = v_item and created_at = now(); end if;
    if found then result := jsonb_set(result, '{item,source}', '"OWNER_PROXY"'); end if;
  end if;
  return result;
end $function$
;
-- called by: companion_api
