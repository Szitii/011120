CREATE OR REPLACE FUNCTION companion_private.chat_greeting_due(c companion_private.chats, p_level text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $function$
declare gap interval := case p_level when 'OFTEN' then interval '3 hours' else interval '8 hours' end;
  v_zone text; v_local timestamp; last_id uuid; last_at timestamptz;
begin
  if c.direct_companion_id is null or p_level is null or p_level not in ('SOMETIMES', 'OFTEN') then return false; end if;
  v_zone := companion_private.companion_zone(c.direct_companion_id);
  begin
    v_local := now() at time zone v_zone;
  exception when data_exception then -- a zone this server does not know
    v_zone := 'Asia/Shanghai';
    v_local := now() at time zone v_zone;
  end;
  -- By day only: not from 23:00, and not before 8:00 plus up to two hours, another minute for every chat and day.
  if extract(hour from v_local) >= 23 or extract(hour from v_local) * 60 + extract(minute from v_local)
      < 480 + ((hashtext(c.id::text || v_local::date::text) & 2147483647) % 120) then
    return false;
  end if;
  select h.id, h.shown_at into last_id, last_at from companion_private.chat_messages h
    where h.chat_id = c.id and h.companion_id is null and h.status = 'SENT' order by h.shown_at desc, h.id desc limit 1;
  -- The extra wait: 0 to 99 hundredths of the gap, the same every time for the same last message.
  if last_at is null or last_at < now() - interval '7 days'
    or last_at > now() - gap - gap * (((hashtext(last_id::text) & 2147483647) % 100) / 100.0) then return false; end if;
  -- Nothing waiting to be answered (a turn of its own that nobody wrote does not count: chat_reach_begin lets it go);
  -- nothing it wrote first, a reminder included, still unanswered; no attempt of its own within the gap.
  return not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.status = 'PENDING'
      and not (h.reply_to = 'SELF' and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'))
    -- (The Owner's last message is at least a gap old here, and a turn is shown no earlier than it was
    -- queued: so all of this lies after that message or is still pending, and the chat's older
    -- messages are never read.)
    and not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.shown_at > last_at
      and ((h.reply_to in ('SELF', 'REMINDER') and h.status = 'SENT') or (h.reply_to = 'SELF' and h.created_at > now() - gap)))
    and not exists(select 1 from companion_private.chat_messages h where h.chat_id = c.id and h.status = 'PENDING'
      and h.reply_to = 'SELF' and h.created_at > now() - gap)
    and (select count(*) from companion_private.chat_messages h where h.chat_id = c.id and h.reply_to = 'SELF'
        and h.status = 'SENT' and h.part = 1 and h.shown_at >= date_trunc('day', v_local) at time zone v_zone)
      < case p_level when 'OFTEN' then 2 else 1 end;
end $function$
;
-- called by: nobody but other functions
