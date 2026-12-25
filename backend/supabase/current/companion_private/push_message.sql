CREATE OR REPLACE FUNCTION companion_private.push_message()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; v_name text; v_note text;
begin
  if not companion_private.feature_on('PUSH') then return null; end if;
  select * into c from companion_private.chats where id = new.chat_id;
  if c.direct_companion_id is null
      or not exists(select 1 from companion_private.push_devices d where d.owner_id = c.owner_id and d.messages) then
    return null;
  end if;
  select i.display_name into v_name from public.companions co
    join public.companion_identities i on i.id = co.current_identity_version_id where co.id = new.companion_id;
  if new.reply_to = 'REMINDER' then
    select r.note into v_note from companion_private.chat_reminders r where r.turn_id = new.id;
  end if;
  insert into companion_private.push_outbox(owner_id, category, title, body, data, message_id, due_at, expires_at)
    values (c.owner_id, 'MESSAGE', coalesce(nullif(left(btrim(v_name), 40), ''), '家机'),
      case when v_note is not null then '提醒你：' || v_note else '给你发了一条新消息' end,
      jsonb_build_object('kind', case new.reply_to when 'REMINDER' then 'REMINDER' when 'SELF' then 'GREETING' else 'REPLY' end,
        'chatId', new.chat_id, 'companionId', new.companion_id, 'messageId', new.id),
      new.id, new.shown_at + interval '5 seconds', new.shown_at + interval '1 hour');
  return null;
exception when others then
  return null;
end $function$
;
-- called by: nobody but other functions
