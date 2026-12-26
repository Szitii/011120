CREATE OR REPLACE FUNCTION companion_private.chat_unread(c companion_private.chats)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_at timestamptz; v_id uuid;
begin
  select r.read_at, r.read_id into v_at, v_id from companion_private.chat_reads r where r.chat_id = c.id and r.owner_id = c.owner_id;
  return (select count(*)::integer from companion_private.chat_messages x
    where x.chat_id = c.id and x.companion_id is not null and x.status in ('SENT', 'FAILED', 'BLOCKED') and x.shown_at <= now()
      and (x.shown_at, x.id) > (coalesce(v_at, '-infinity'), coalesce(v_id, '00000000-0000-0000-0000-000000000000')));
end $function$
;
-- called by: nobody but other functions
