CREATE OR REPLACE FUNCTION public.own_voice_remove(p_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v companion_private.owner_voices%rowtype;
begin
  update companion_private.owner_voices set status = 'REMOVED', removed_at = now()
    where id = p_id and owner_id = companion_private.chat_owner() and status = 'READY' returning * into v;
  if not found then raise exception using errcode='P0001', message='voice not found'; end if;
  return jsonb_build_object('provider', v.provider, 'providerVoice', v.provider_voice);
end $function$
;
-- called by: companion_api
