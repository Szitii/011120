CREATE OR REPLACE FUNCTION companion_private.memory_ready(p_chat uuid, p_since timestamp with time zone, p_level text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $function$
begin
  return (select p_level <> 'OFF' and x.said > 0 and (
      x.said >= case p_level when 'OFTEN' then k.memory_every_often else k.memory_every end
      or x.size >= k.memory_batch_chars
      or (x.words >= 20 and x.last_at < now() - make_interval(mins => k.memory_quiet_minutes)))
    from companion_private.chat_quota k, lateral (
      select count(*) filter (where h.companion_id is null) as said, coalesce(sum(char_length(h.body)), 0) as size,
        coalesce(sum(char_length(h.body)) filter (where h.companion_id is null), 0) as words, max(h.shown_at) as last_at
      from (select y.companion_id, y.body, y.shown_at from companion_private.chat_messages y
        where y.chat_id = p_chat and y.body is not null and y.status = 'SENT'
          and y.shown_at > coalesce(p_since, '-infinity') and y.shown_at <= now()
        order by y.shown_at, y.id limit 1000) h) x);
end $function$
;
-- called by: nobody but other functions
