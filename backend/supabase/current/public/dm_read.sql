CREATE OR REPLACE FUNCTION public.dm_read(p_conversation uuid, p_message uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype; v_at timestamptz := now();
begin
  c := companion_private.dm_mine(p_conversation, me);
  if p_message is not null then
    select created_at into v_at from companion_private.dm_messages where id = p_message and conversation_id = c.id;
    if not found then raise exception using errcode='P0001', message='message not found'; end if;
  end if;
  update companion_private.dm_members set read_at = greatest(coalesce(read_at, v_at), v_at)
    where conversation_id = c.id and actor_id = me;
  return companion_private.dm_conversation_json(c, me);
end $function$
;
-- called by: companion_api
