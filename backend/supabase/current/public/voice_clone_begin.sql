CREATE OR REPLACE FUNCTION public.voice_clone_begin(p_name text, p_consent boolean, p_provider text DEFAULT NULL::text, p_provider_voice text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_name text := btrim(coalesce(p_name, '')); v_id text;
begin
  if not companion_private.feature_on('VOICE_CLONE') then
    raise exception using errcode='55000', message='voice cloning is off';
  end if;
  if p_consent is not true or char_length(v_name) not between 1 and 20 or v_name ~ '[[:cntrl:]]' then
    raise exception using errcode='22023', message='invalid voice';
  end if;
  -- One at a time per Owner, so two requests cannot both fit under the limit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('own-voice:' || o::text, 0));
  -- A clone that never finished (the server stopped in the middle) no longer holds a place; one the provider may have made is to be deleted there.
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now()
    where owner_id = o and status = 'CLONING' and created_at < now() - interval '10 minutes' and provider_voice is not null;
  delete from companion_private.owner_voices where owner_id = o and status = 'CLONING' and created_at < now() - interval '10 minutes';
  if (select count(*) from companion_private.owner_voices where owner_id = o and status in ('CLONING', 'READY'))
      >= (select own_voices from companion_private.chat_quota)
    or (select count(*) from companion_private.owner_voices where owner_id = o and status = 'CLONING')
        + (select count(*) from public.audit_events where actor_id = o and action = 'VOICE_CLONE' and occurred_at > now() - interval '30 days')
      >= (select own_voice_makes_per_month from companion_private.chat_quota) then
    raise exception using errcode='55000', message='voice limit reached';
  end if;
  v_id := 'own-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 12);
  insert into companion_private.owner_voices(id, owner_id, name, status, provider, provider_voice, consented_at)
    values (v_id, o, v_name, 'CLONING', p_provider, p_provider_voice, now());
  return jsonb_build_object('id', v_id);
end $function$
;
-- called by: companion_api
