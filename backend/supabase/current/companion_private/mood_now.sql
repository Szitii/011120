CREATE OR REPLACE FUNCTION companion_private.mood_now(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s companion_private.companion_moods%rowtype; left_now integer;
begin
  if not companion_private.feature_on('COMPANION_MOOD') then return null; end if;
  select * into s from companion_private.companion_moods where companion_id = p_companion;
  if not found then return null; end if;
  left_now := companion_private.mood_left(s.mood, s.strength, s.since);
  if left_now <= 0 then return null; end if;
  return jsonb_build_object('mood', s.mood, 'strength', left_now, 'cause', s.cause, 'since', s.since);
end $function$
;
-- called by: nobody but other functions
