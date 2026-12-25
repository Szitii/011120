CREATE OR REPLACE FUNCTION public.chat_first_word_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); x public.companions%rowtype; c companion_private.chats%rowtype;
  tries integer; last_try timestamptz;
begin
  perform companion_private.owned_companion(p_companion); -- "companion not found" unless it is the Owner's
  select * into x from public.companions where id = p_companion;
  if companion_private.first_word_wanted(x) is not true then return jsonb_build_object('status', 'NOT_DUE'); end if;
  perform public.chat_open(array[p_companion], null, encode(sha256(convert_to(p_companion::text, 'UTF8')), 'hex'));
  select * into c from companion_private.chats where owner_id = o and direct_companion_id = p_companion for update;
  perform companion_private.chat_settings_for(p_companion);
  -- A try that nobody wrote within two minutes is let go, like any turn of its own (chat_reach_begin).
  perform companion_private.chat_abandon_compute(o, h.compute_tx) from companion_private.chat_messages h
    where h.chat_id = c.id and h.status = 'PENDING' and h.reply_to = 'SELF' and h.compute_tx is not null
      and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes';
  update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null, compute_tx = null
    where chat_id = c.id and status = 'PENDING' and reply_to = 'SELF' and coalesce(claimed_at, created_at) < now() - interval '2 minutes';
  select count(*), max(h.shown_at) into tries, last_try from companion_private.chat_messages h where h.chat_id = c.id and h.reply_to = 'SELF';
  if tries >= 3 or exists(select 1 from companion_private.chat_messages h
      where h.chat_id = c.id and (h.companion_id is null or h.status = 'SENT')) then
    update companion_private.chat_settings set first_word_at = now() where companion_id = p_companion;
    return jsonb_build_object('status', 'NOT_DUE');
  end if;
  if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING') then
    return jsonb_build_object('status', 'BUSY');
  end if;
  if last_try > now() - interval '2 minutes' then return jsonb_build_object('status', 'NOT_DUE'); end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values (c.id, p_companion, 'PENDING', 'SELF', true);
  return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
end $function$
;
-- called by: companion_api
