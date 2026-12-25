CREATE OR REPLACE FUNCTION companion_private.import_review_payload(p_import companion_private.companion_imports)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_strip_nulls(jsonb_build_object(
    'id',p_import.id,
    'status',p_import.status,
    'statusHistory',p_import.status_history,
    'originalSha256',p_import.original_sha256,
    'byteLength',p_import.byte_length,
    'parserVersion',p_import.parser_version,
    'policyVersion',p_import.policy_version,
    'sourceFormat',p_import.source_format,
    'draft',p_import.normalized_draft,
    'findings',coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id',f.finding_key,'type',f.finding_type,'severity',f.severity,
        'sourcePath',f.source_path,'action',f.action,'evidenceHash',f.evidence_hash,
        'safePreview',f.safe_preview,'keptCharacters',f.kept_characters,'totalCharacters',f.total_characters
      )) order by f.created_at,f.id)
      from companion_private.import_findings f where f.import_id=p_import.id
    ),'[]'::jsonb),
    'rejectionCode',p_import.rejection_code,
    'approvedIdentityId',p_import.approved_identity_id
  ))
$function$
;
-- called by: service_role
