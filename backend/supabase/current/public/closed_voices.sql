CREATE OR REPLACE FUNCTION public.closed_voices()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'provider', v.provider, 'providerVoice', v.provider_voice)), '[]')
  from (select x.* from companion_private.owner_voices x where x.status <> 'READY' and companion_private.voice_to_forget(x) order by random() limit 20) v
$function$
;
-- called by: companion_api
