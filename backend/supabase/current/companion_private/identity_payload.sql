CREATE OR REPLACE FUNCTION companion_private.identity_payload(p_identity companion_identities)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_identity.id,
    'companionId',p_identity.companion_id,
    'version',p_identity.version,
    'displayName',p_identity.display_name,
    'identitySummary',p_identity.identity_document->>'identitySummary',
    'personaTraits',coalesce(p_identity.identity_document->'personaTraits','[]'::jsonb),
    'speakingStyle',coalesce(p_identity.identity_document->'speakingStyle','{}'::jsonb),
    'values',coalesce(p_identity.identity_document->'values','[]'::jsonb),
    'boundaries',coalesce(p_identity.identity_document->'boundaries','[]'::jsonb),
    'aspirations',coalesce(p_identity.identity_document->'aspirations','[]'::jsonb),
    'appearance',coalesce(p_identity.identity_document->'appearance','{}'::jsonb),
    'pronouns',p_identity.identity_document->>'pronouns',
    'togetherSince',p_identity.identity_document->>'togetherSince',
    'sourceManifest',p_identity.source_manifest,
    'contentHash',p_identity.content_hash,
    'createdBy',p_identity.created_by,
    'approvedByOwnerAt',p_identity.approved_by_owner_at,
    'supersedesIdentityId',p_identity.supersedes_identity_id
  ))
$function$
;
-- called by: service_role
