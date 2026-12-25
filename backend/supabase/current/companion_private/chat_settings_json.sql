CREATE OR REPLACE FUNCTION companion_private.chat_settings_json(s companion_private.chat_settings)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_build_object('groupActivity', s.group_activity, 'companionInteraction', s.companion_interaction,
    'model', s.model, 'voice', s.voice, 'preferredUserTitle', s.owner_title, 'autoMemory', s.auto_memory,
    'proactive', s.proactive, 'replyRules', s.reply_rules, 'ownKeyLife', s.own_key_life, 'revision', s.revision)
$function$
;
-- called by: nobody but other functions
