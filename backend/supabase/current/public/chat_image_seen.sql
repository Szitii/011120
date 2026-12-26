CREATE OR REPLACE FUNCTION public.chat_image_seen(p_path text, p_description text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_description text := btrim(p_description, E' \t\r\n');
begin
  if p_description is not null and (v_description !~ '\S' or char_length(v_description) > 1000) then
    raise exception using errcode='22023', message='invalid description';
  end if;
  update companion_private.chat_images i set description = v_description, attempts = i.attempts + 1, looked_at = now()
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where i.object_name = p_path and m.id = i.message_id and c.owner_id = o and i.description is null;
  return jsonb_build_object('noted', found);
end $function$
;
-- called by: companion_api
