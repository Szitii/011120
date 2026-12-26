CREATE OR REPLACE FUNCTION public.chat_crisis_refused(p_chat uuid, p_level text, p_category text, p_notice text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype; f uuid; v_notify boolean;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = o;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  -- One at a time per Owner, so two messages cannot both send the notice.
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  v_notify := p_level = 'HIGH' and nullif(btrim(coalesce(p_notice, '')), '') is not null
    and not exists(select 1 from companion_private.crisis_events x where x.owner_id = o and x.notified and x.created_at > now() - interval '24 hours');
  if not v_notify and (select count(*) from companion_private.crisis_events x where x.owner_id = o and x.message_id is null and x.level = p_level and x.handled_at is null
      and x.created_at > now() - interval '1 hour') >= 5 then return jsonb_build_object('recorded', false, 'notified', false); end if;
  insert into companion_private.crisis_events(owner_id, chat_id, companion_id, level, category, notified)
    values (o, c.id, c.direct_companion_id, p_level, p_category, v_notify);
  if v_notify then
    insert into companion_private.feedback_messages(feedback_id, author, operator, body)
      values (f, 'NOTICE', 'system', companion_private.feedback_body(p_notice));
    update companion_private.feedback set updated_at = now() where id = f;
  end if;
  return jsonb_build_object('recorded', true, 'notified', v_notify);
end $function$
;
-- called by: companion_api
