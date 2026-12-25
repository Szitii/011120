CREATE OR REPLACE FUNCTION companion_private.chat_interrupted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  with late as (
    select x.id, row_number() over (order by x.shown_at desc, x.id desc) as n from companion_private.chat_messages x
      where x.chat_id = new.chat_id and x.status = 'SENT' and x.shown_at > now() and x.companion_id is not null and x.reply_to <> 'COMPANION'),
  shown as (
    update companion_private.chat_messages x set typing_at = null, shown_at = now() - late.n * interval '1 microsecond'
      from late where x.id = late.id returning x.id)
  update companion_private.push_outbox q set due_at = least(q.due_at, now() + interval '5 seconds')
    from shown where q.message_id = shown.id;
  return new;
end $function$
;
-- called by: nobody but other functions
