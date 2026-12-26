CREATE OR REPLACE FUNCTION companion_private.crisis_event_json(e companion_private.crisis_events)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', e.id, 'createdAt', e.created_at, 'level', e.level, 'category', e.category,
    'notified', e.notified, 'chatId', e.chat_id, 'messageId', e.message_id,
    'owner', (select jsonb_build_object('id', e.owner_id, 'displayName', o.display_name, 'status', o.status) from public.owners o where o.id = e.owner_id),
    'companion', case when e.companion_id is null then null else jsonb_build_object('id', e.companion_id, 'displayName',
      (select i.display_name from public.companions c join public.companion_identities i on i.id = c.current_identity_version_id
        where c.id = e.companion_id)) end,
    'members', case when e.chat_id is null then '[]'::jsonb else companion_private.chat_members_json(e.chat_id) end,
    'before', (select count(*) from companion_private.crisis_events y where y.owner_id = e.owner_id and (y.created_at, y.id) < (e.created_at, e.id)),
    'handledAt', e.handled_at, 'handledBy', e.handled_by, 'handledNote', e.handled_note)
$function$
;
-- called by: nobody but other functions
