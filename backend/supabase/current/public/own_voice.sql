CREATE OR REPLACE FUNCTION public.own_voice(p_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('provider', v.provider, 'providerVoice', v.provider_voice)
  from companion_private.owner_voices v
  where v.id = p_id and v.owner_id = companion_private.chat_owner() and v.status = 'READY'
$function$
;
-- called by: companion_api
