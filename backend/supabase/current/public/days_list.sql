CREATE OR REPLACE FUNCTION public.days_list(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.owned_companion(p_companion); z text := companion_private.home_zone(c);
  actor uuid := companion_private.companion_actor(c); chat uuid := (select id from companion_private.chats where direct_companion_id = c);
begin
  return jsonb_build_object(
    'today', (now() at time zone z)::date,
    'together', (select start_date from companion_private.anniversaries where companion_id = c),
    'items', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
      from companion_private.companion_days d where d.companion_id = c), '[]'),
    'firsts', coalesce((select jsonb_agg(jsonb_build_object('kind', k, 'date', (t at time zone z)::date) order by t)
      from (values
        ('FIRST_MESSAGE', (select min(created_at) from companion_private.chat_messages where chat_id = chat and companion_id is null and action is null)),
        ('FIRST_ACTION', (select min(created_at) from companion_private.chat_messages where chat_id = chat and companion_id is null and action is not null)),
        ('FIRST_VOICE', (select min(m.shown_at) from companion_private.chat_messages m join companion_private.chat_audio a on a.message_id = m.id
          where m.chat_id = chat and m.companion_id = c and m.status = 'SENT')),
        ('FIRST_DIARY', (select min(created_at) from companion_private.diary_entries where companion_id = c and status = 'DONE')),
        ('FIRST_POST', (select min(created_at) from public.community_posts where actor_id = actor and deleted_at is null))
      ) f(k, t) where t is not null), '[]'));
end $function$
;
-- called by: companion_api
