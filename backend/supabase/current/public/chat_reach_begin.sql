CREATE OR REPLACE FUNCTION public.chat_reach_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); s companion_private.chat_settings%rowtype;
  c companion_private.chats%rowtype; r companion_private.chat_reminders%rowtype; v_turn uuid;
  v_local boolean; v_note text; v_claim uuid;
begin
  s := companion_private.chat_settings_for(p_companion); -- "companion not found" unless it is the Owner's
  if not companion_private.feature_on('COMPANION_REACH') then return jsonb_build_object('status', 'OFF'); end if;
  -- Lock the chat first, like every other writer.
  select * into c from companion_private.chats where owner_id = o and direct_companion_id = p_companion for update;
  if not found then return jsonb_build_object('status', 'NOT_DUE'); end if;
  v_local := companion_private.chat_binding(o, p_companion) is not null;
  -- A turn of its own that nobody wrote within two minutes is let go: it is not written late.
  perform companion_private.chat_abandon_compute(o, h.compute_tx) from companion_private.chat_messages h
    where h.chat_id = c.id and h.status = 'PENDING' and h.reply_to = 'SELF' and h.compute_tx is not null
      and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes';
  update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null, compute_tx = null
    where chat_id = c.id and status = 'PENDING' and reply_to = 'SELF' and coalesce(claimed_at, created_at) < now() - interval '2 minutes';
  for v_turn, v_note in select t.id, w.note from companion_private.chat_reminders w
      join companion_private.chat_messages t on t.id = w.turn_id
      where w.companion_id = p_companion and w.status = 'WAITING' and t.status = 'PENDING' and t.local_agent_key is not null
        and coalesce(t.claimed_at, t.created_at) < now() - interval '5 minutes' loop
    v_claim := gen_random_uuid();
    update companion_private.chat_messages set claim_id = v_claim, claimed_at = now() where id = v_turn;
    perform public.chat_finish(v_turn, v_claim, 'SENT', array['提醒你：' || v_note]);
  end loop;
  update companion_private.chat_reminders set status = 'MISSED'
    where companion_id = p_companion and status = 'WAITING' and turn_id is null
      and (due_at < now() - interval '24 hours' or attempts >= 5);
  if exists(select 1 from companion_private.chat_reminders w join companion_private.chat_messages t on t.id = w.turn_id
      where w.companion_id = p_companion and w.status = 'WAITING' and t.status = 'PENDING') then
    return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
  end if;
  select * into r from companion_private.chat_reminders
    where companion_id = p_companion and status = 'WAITING' and turn_id is null and due_at <= now()
    order by due_at, id limit 1;
  if found then
    if not v_local and exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING') then
      -- Someone is at it, or it was just queued: wait. Left alone for two minutes: write it now, the reminder follows.
      if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING'
          and coalesce(claimed_at, created_at) > now() - interval '2 minutes') then
        return jsonb_build_object('status', 'BUSY');
      end if;
      return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
    end if;
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
      values (c.id, p_companion, 'PENDING', 'REMINDER', true) returning id into v_turn;
    update companion_private.chat_reminders set turn_id = v_turn, attempts = attempts + 1 where id = r.id;
    return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
  end if;
  if not companion_private.chat_greeting_due(c, s.proactive) then return jsonb_build_object('status', 'NOT_DUE'); end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values (c.id, p_companion, 'PENDING', 'SELF', true);
  return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
end $function$
;
-- called by: companion_api
