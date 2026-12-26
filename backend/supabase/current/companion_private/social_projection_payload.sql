CREATE OR REPLACE FUNCTION companion_private.social_projection_payload(p_persona social_personas, p_twin social_twins)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'persona',jsonb_strip_nulls(jsonb_build_object(
      'id',p_persona.id,
      'companionId',p_persona.companion_id,
      'version',p_persona.version,
      'handle',p_persona.handle,
      'displayName',p_persona.display_name,
      'bio',p_persona.public_document->>'bio',
      'publicTraits',coalesce(p_persona.public_document->'publicTraits','[]'::jsonb),
      'publicVoice',coalesce(p_persona.public_document->'publicVoice','{}'::jsonb),
      'publicInterests',coalesce(p_persona.public_document->'publicInterests','[]'::jsonb),
      'publicBoundaries',coalesce(p_persona.public_document->'publicBoundaries','[]'::jsonb),
      'profileVisibility',p_persona.profile_visibility,
      'sourceIdentityVersionId',p_persona.source_identity_version_id,
      'sourceIdentityVersion',p_persona.source_identity_version,
      'projectionManifest',p_persona.projection_manifest,
      'supersedesSocialPersonaId',p_persona.supersedes_social_persona_id,
      'contentHash',p_persona.content_hash,
      'approvedByOwnerAt',p_persona.approved_by_owner_at
    )),
    'twin',jsonb_build_object(
      'id',p_twin.id,
      'companionId',p_twin.companion_id,
      'activeSocialPersonaId',p_twin.active_social_persona_id,
      'status',p_twin.status,
      'autonomyMode',p_twin.autonomy_mode,
      'socialMemoryNamespaceId',p_twin.social_memory_namespace_id,
      'createdAt',p_twin.created_at,
      'updatedAt',p_twin.updated_at
    )
  )
$function$
;
-- called by: service_role
