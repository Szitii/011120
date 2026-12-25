CREATE OR REPLACE FUNCTION public.dm_send(p_conversation uuid, p_body text, p_share jsonb, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := companion_private.dm_me(); v_other uuid;
begin
  select other_id into v_other from companion_private.dm_members where conversation_id = p_conversation and actor_id = me;
  if not found then raise exception using errcode='P0001', message='conversation not found'; end if;
  return companion_private.dm_write(me, v_other, p_body, p_share, p_key);
end $function$
;
-- called by: companion_api
