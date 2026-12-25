CREATE OR REPLACE FUNCTION companion_private.controls_payload(p_controls companion_controls)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'companionId',p_controls.companion_id,
    'schemaVersion',p_controls.schema_version,
    'revision',p_controls.revision,
    'settings',jsonb_build_object(
      'socialTwinVisibility',p_controls.social_twin_visibility,
      'socialAutonomyMode',p_controls.social_autonomy_mode,
      'memorySharingScope',p_controls.memory_sharing_scope,
      'notificationsEnabled',p_controls.notifications_enabled
    ),
    'supported',jsonb_build_object(
      'socialTwinVisibility',jsonb_build_array('PRIVATE','PUBLIC'),
      'socialAutonomyMode',jsonb_build_array('QUIET','NORMAL','ACTIVE','CUSTOM'),
      'memorySharingScope',jsonb_build_array('PERMISSION_GATED_SOCIAL_ONLY'),
      'notificationsEnabled',true
    )
  )
$function$
;
-- called by: service_role
