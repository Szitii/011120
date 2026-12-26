CREATE OR REPLACE FUNCTION companion_private.chat_owner_context(p_owner uuid, p_companion uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'timeZone', companion_private.companion_zone(p_companion),
    'ownerName', coalesce(
      (select s.owner_title from companion_private.chat_settings s where s.companion_id = p_companion),
      (select coalesce(a.human_display_name, o.display_name) from public.owners o
        left join public.community_actors a on a.owner_id = o.id and a.kind = 'HUMAN' where o.id = p_owner)),
    'mood', companion_private.mood_now(p_companion),
    'canFeel', companion_private.feature_on('COMPANION_MOOD'),
    'days', jsonb_build_object(
      -- The same today as marry, divorce and the days list (the anniversary's time zone).
      'today', companion_private.home_today(p_companion),
      'together', (select start_date from companion_private.anniversaries where companion_id = p_companion),
      'married', (select day from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED' and ended_on is null),
      'divorced', (select max(ended_on) from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED'
        and not exists(select 1 from companion_private.companion_days where companion_id = p_companion and kind = 'MARRIED' and ended_on is null)),
      'own', coalesce((select jsonb_agg(jsonb_build_object('title', title, 'date', day) order by day)
        from companion_private.companion_days where companion_id = p_companion and kind = 'CUSTOM'), '[]')),
    'secret', (select jsonb_build_object('phrase', phrase, 'meaning', meaning) from companion_private.companion_secrets where companion_id = p_companion),
    'city', case when companion_private.feature_on('COMPANION_WEATHER') then companion_private.owner_city_json(p_owner) end,
    'followUps', companion_private.follow_ups_due(p_companion),
    'life', companion_private.life_now(p_companion))
$function$
;
-- called by: nobody but other functions
