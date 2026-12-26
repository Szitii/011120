CREATE OR REPLACE FUNCTION public.chat_delete(p_chat uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; v_paths text[];
begin
  c := companion_private.chat_for(p_chat);
  -- (Not chat_settings_for: the chat of a Companion that is quarantined can be deleted too.)
  if c.direct_companion_id is not null then
    insert into companion_private.chat_settings as s (companion_id, first_word_at) values (c.direct_companion_id, now())
      on conflict (companion_id) do update set first_word_at = coalesce(s.first_word_at, excluded.first_word_at);
  end if;
  perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
    where x.chat_id = c.id and x.compute_tx is not null;
  select array_agg(i.object_name) into v_paths from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id where m.chat_id = c.id;
  delete from companion_private.chats where id = c.id;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (c.owner_id, 'OWNER', c.owner_id, 'CHAT_DELETE', 'CHAT', c.id);
  return jsonb_build_object('deleted', true, 'droppedImages', coalesce(to_jsonb(v_paths), '[]'));
end $function$
;
-- called by: companion_api
