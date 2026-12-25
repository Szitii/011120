CREATE OR REPLACE FUNCTION public.create_companion_import(p_raw_payload text, p_original_sha256 text, p_byte_length integer, p_parser_version text, p_policy_version text, p_source_format text, p_draft jsonb, p_findings jsonb, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.owners%rowtype; existing companion_private.companion_imports%rowtype; created companion_private.companion_imports%rowtype; f jsonb; new_id uuid:=gen_random_uuid();
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_raw_payload is null or p_byte_length<1 or p_byte_length>262144
    or p_original_sha256!~'^[a-f0-9]{64}$' or p_idempotency_key_hash!~'^[a-f0-9]{64}$'
    or p_request_hash!~'^[a-f0-9]{64}$' or p_source_format not in ('CHARACTER_CARD_JSON_V2','LEGACY_CHARACTER_JSON')
    or p_draft is null or jsonb_typeof(p_draft)<>'object' or p_findings is null or jsonb_typeof(p_findings)<>'array'
    or jsonb_array_length(p_findings)>1000 or octet_length(p_findings::text)>1048576 then
    raise exception using errcode='22023',message='invalid sanitized Companion import';
  end if;
  if octet_length(convert_to(p_raw_payload,'UTF8'))<>p_byte_length
    or encode(sha256(convert_to(p_raw_payload,'UTF8')),'hex')<>p_original_sha256 then
    raise exception using errcode='22023',message='Companion import payload attribution mismatch';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.companion_imports
    where owner_id=actor.id and import_idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.request_hash<>p_request_hash or existing.original_sha256<>p_original_sha256 then
      raise exception using errcode='23505',message='Companion import idempotency key reused with a different request';
    end if;
    return query select companion_private.import_review_payload(existing); return;
  end if;

  insert into companion_private.companion_imports(
    id,owner_id,status,status_history,original_sha256,byte_length,parser_version,policy_version,
    source_format,raw_payload,normalized_draft,import_idempotency_key_hash,request_hash
  ) values(
    new_id,actor.id,'REVIEWABLE','["UPLOADED","QUARANTINED","REVIEWABLE"]'::jsonb,
    p_original_sha256,p_byte_length,p_parser_version,p_policy_version,p_source_format,
    null,companion_private.import_redact(p_draft),p_idempotency_key_hash,p_request_hash
  ) returning * into created;

  for f in select * from jsonb_array_elements(p_findings) loop
    if coalesce(f->>'id','')='' or coalesce(f->>'type','')='' or coalesce(f->>'severity','')=''
      or coalesce(f->>'sourcePath','')='' or coalesce(f->>'action','')='' or coalesce(f->>'evidenceHash','')!~'^[a-f0-9]{64}$' then
      raise exception using errcode='22023',message='invalid sanitized import finding';
    end if;
    insert into companion_private.import_findings(
      import_id,finding_key,finding_type,severity,source_path,action,evidence_hash,safe_preview,kept_characters,total_characters
    ) values(
      new_id,f->>'id',f->>'type',f->>'severity',f->>'sourcePath',f->>'action',f->>'evidenceHash',f->>'safePreview',
      (f->>'keptCharacters')::integer,(f->>'totalCharacters')::integer
    );
  end loop;

  insert into public.audit_events(id,owner_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values(gen_random_uuid(),actor.id,'OWNER',actor.id,'COMPANION_IMPORT_CREATED','COMPANION_IMPORT',new_id,p_original_sha256,statement_timestamp());

  return query select companion_private.import_review_payload(created);
end $function$
;
-- called by: companion_api, service_role
