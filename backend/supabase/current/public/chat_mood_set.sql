CREATE OR REPLACE FUNCTION public.chat_mood_set(p_reply uuid, p_mood text, p_strength integer, p_cause text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_companion uuid; v_cause text := nullif(btrim(p_cause), '');
begin
  if p_mood is null or p_mood not in ('开心', '兴奋', '害羞', '担心', '难过', '委屈', '生气', '平静')
    or p_strength is null or p_strength not between 1 and 3 or char_length(v_cause) > 30 then
    raise exception using errcode='22023', message='invalid mood';
  end if;
  select h.companion_id into v_companion from companion_private.chat_messages h
    join companion_private.chats c on c.id = h.chat_id
    where h.id = p_reply and c.owner_id = companion_private.chat_owner() and h.companion_id is not null
      and h.status = 'SENT' and h.shown_at > now() - interval '10 minutes';
  if v_companion is null or not companion_private.feature_on('COMPANION_MOOD') then
    return jsonb_build_object('saved', false);
  end if;
  if p_mood = '平静' then
    delete from companion_private.companion_moods where companion_id = v_companion;
  else
    insert into companion_private.companion_moods(companion_id, mood, strength, cause, since)
      values (v_companion, p_mood, case when p_mood in ('开心', '兴奋', '害羞') then p_strength else least(p_strength, 2) end,
        v_cause, now())
      on conflict (companion_id) do update set mood = excluded.mood, strength = excluded.strength, cause = excluded.cause,
        since = excluded.since;
  end if;
  return jsonb_build_object('saved', true);
end $function$
;
-- called by: companion_api
