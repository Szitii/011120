CREATE OR REPLACE FUNCTION public.chat_reminder_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion);
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.chat_reminder_json(r) order by r.due_at, r.id)
    from companion_private.chat_reminders r
    where r.companion_id = c and r.status = 'WAITING' and r.due_at > now() - interval '24 hours'), '[]'));
end $function$
;
-- called by: companion_api
