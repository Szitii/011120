CREATE OR REPLACE FUNCTION public.secret_set(p_companion uuid, p_phrase text, p_meaning text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); v_phrase text := btrim(p_phrase); v_meaning text := nullif(btrim(p_meaning), '');
begin
  if v_phrase is null then
    delete from companion_private.companion_secrets where companion_id = c;
  elsif v_phrase !~ '\S' or char_length(v_phrase) > 40 or char_length(v_meaning) > 200 then
    raise exception using errcode='22023', message='invalid secret';
  else
    insert into companion_private.companion_secrets(companion_id, phrase, meaning) values (c, v_phrase, v_meaning)
      on conflict (companion_id) do update set phrase = excluded.phrase, meaning = excluded.meaning, updated_at = now();
  end if;
  return public.secret_get(c);
end $function$
;
-- called by: companion_api
