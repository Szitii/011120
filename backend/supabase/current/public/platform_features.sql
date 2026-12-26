CREATE OR REPLACE FUNCTION public.platform_features()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('groupChatCreate', companion_private.feature_on('GROUP_CHAT_CREATE'),
    'groupChatSend', companion_private.feature_on('GROUP_CHAT_SEND'),
    'voiceInput', companion_private.feature_on('VOICE_INPUT'),
    'companionReach', companion_private.feature_on('COMPANION_REACH'),
    'companionTools', companion_private.feature_on('COMPANION_TOOLS'),
    'push', companion_private.feature_on('PUSH'),
    'companionMood', companion_private.feature_on('COMPANION_MOOD'),
    'covenantRequired', companion_private.feature_on('COVENANT_REQUIRED'),
    'companionWeather', companion_private.feature_on('COMPANION_WEATHER'),
    'userDms', companion_private.feature_on('USER_DMS'),
    'voiceClone', companion_private.feature_on('VOICE_CLONE'),
    'chatLogTwin', companion_private.feature_on('CHAT_LOG_TWIN'),
    'legalRequired', companion_private.feature_on('LEGAL_REQUIRED'))
$function$
;
-- called by: companion_api
