CREATE OR REPLACE FUNCTION companion_private.chat_reminder_json(r companion_private.chat_reminders)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
  select jsonb_build_object('id', r.id, 'dueAt', r.due_at, 'note', r.note,
    'status', case when r.status = 'WAITING' and r.due_at < now() - interval '24 hours' then 'MISSED' else r.status end)
$function$
;
-- called by: nobody but other functions
