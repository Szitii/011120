CREATE OR REPLACE FUNCTION companion_private.chat_told_chars(h companion_private.chat_messages)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select 12 + coalesce(char_length(h.body), 0)
    + coalesce((select sum(12 + least(300, coalesce(char_length(i.description), 0)))::integer from companion_private.chat_images i where i.message_id = h.id), 0)
    + coalesce((select 60 + least(1500, coalesce(char_length(t.result), 0)) from companion_private.tool_requests t where t.message_id = h.id), 0)
    + case when h.share_kind is null then 0 else 400 end
$function$
;
-- called by: nobody but other functions
