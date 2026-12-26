CREATE OR REPLACE FUNCTION public.create_twin_import(p_statement_version integer, p_raw_payload text, p_original_sha256 text, p_byte_length integer, p_parser_version text, p_policy_version text, p_source_format text, p_draft jsonb, p_findings jsonb, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v jsonb;
begin
  if not companion_private.feature_on('CHAT_LOG_TWIN') then raise exception using errcode='55000', message='feature off'; end if;
  select c.payload into v from public.create_companion_import(p_raw_payload, p_original_sha256, p_byte_length, p_parser_version,
    p_policy_version, p_source_format, p_draft, p_findings, p_idempotency_key_hash, p_request_hash) c;
  insert into companion_private.chat_log_consents(import_id, owner_id, statement_version)
    values ((v->>'id')::uuid, o, p_statement_version) on conflict (import_id) do nothing;
  return query select v;
end $function$
;
-- called by: companion_api
