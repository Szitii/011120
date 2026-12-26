CREATE OR REPLACE FUNCTION companion_private.push_device_json(d companion_private.push_devices)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('installationId', d.installation_id, 'platform', d.platform,
    'preferences', jsonb_build_object('messages', d.messages, 'communityInteractions', d.community_interactions,
      'companionActivity', d.companion_activity),
    'updatedAt', d.updated_at)
$function$
;
-- called by: nobody but other functions
