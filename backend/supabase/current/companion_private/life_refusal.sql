CREATE OR REPLACE FUNCTION companion_private.life_refusal(p_companion uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when not companion_private.feature_on('COMPANION_LIFE') then 'OFF'
    when exists(select 1 from companion_private.companion_connections k where k.companion_id = p_companion
      and (k.kind = 'EXTERNAL' or not coalesce((select s.own_key_life from companion_private.chat_settings s
        where s.companion_id = p_companion), false))) then 'OWN_MODEL'
    when (select companion_private.chat_binding(c.owner_id, c.id) from public.companions c where c.id = p_companion) is not null then 'OWN_MODEL'
    when extract(hour from now() at time zone companion_private.companion_zone(p_companion)) < companion_private.life_hour() then 'NOT_DUE'
    when not exists(select 1 from companion_private.chat_messages h join companion_private.chats ch on ch.id = h.chat_id
      where ch.direct_companion_id = p_companion and h.companion_id is null and h.status = 'SENT'
        and h.shown_at > now() - interval '3 days') then 'NOT_DUE'
  end
$function$
;
-- called by: nobody but other functions
