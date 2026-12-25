CREATE OR REPLACE FUNCTION companion_private.chat_window(c companion_private.chats)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.chat_quota%rowtype; n bigint; size bigint; v_from timestamptz;
begin
  select * into k from companion_private.chat_quota;
  select count(*), coalesce(sum(companion_private.chat_told_chars(h)), 0) into n, size
    from (select x.* from companion_private.chat_messages x where x.chat_id = c.id and x.status in ('SENT', 'RECALLED')
      and (x.action is null or x.companion_id is not null) and x.shown_at >= coalesce(c.history_from, '-infinity')
      order by x.shown_at desc, x.id desc limit k.history_messages + 1) h;
  if n <= k.history_messages and size <= k.history_chars then return c.history_from; end if;
  select min(w.shown_at) into v_from from (
    select h.shown_at, row_number() over o as n, sum(companion_private.chat_told_chars(h)) over o as size
    from (select x.* from companion_private.chat_messages x where x.chat_id = c.id and x.status in ('SENT', 'RECALLED')
      and (x.action is null or x.companion_id is not null)
      order by x.shown_at desc, x.id desc limit k.history_messages) h
    window o as (order by h.shown_at desc, h.id desc)) w
  where w.n = 1 or (w.n <= k.history_messages * 2 / 3 and w.size <= k.history_chars * 2 / 3);
  update companion_private.chats set history_from = v_from where id = c.id;
  return v_from;
end $function$
;
-- called by: nobody but other functions
