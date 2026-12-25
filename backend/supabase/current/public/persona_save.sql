CREATE OR REPLACE FUNCTION public.persona_save(p_companion uuid, p_version integer, p_fields jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c uuid := companion_private.locked_companion(p_companion); o uuid := companion_private.chat_owner();
  cur public.companion_identities%rowtype; doc jsonb; k text; v text;
  new_id uuid := gen_random_uuid(); manifest jsonb; hash text; at timestamptz := now();
  old_keys constant text[] := array['identitySummary', 'personaTraits', 'speakingStyle', 'values', 'boundaries', 'aspirations'];
begin
  if p_version is null or p_fields is null or jsonb_typeof(p_fields) <> 'object' or p_fields = '{}'
    or exists(select 1 from jsonb_each(p_fields) f
      where f.key not in ('body', 'identitySummary', 'personaTraits', 'speakingStyle', 'values', 'boundaries', 'aspirations', 'dialogueExamples')
        or jsonb_typeof(f.value) <> 'string'
        or char_length(f.value #>> '{}') > case f.key when 'body' then 3000 when 'dialogueExamples' then 1500 else 600 end)
    or (p_fields ? 'body' and p_fields ?| old_keys) then
    raise exception using errcode='22023', message='invalid persona';
  end if;
  select i.* into cur from public.companions x join public.companion_identities i on i.id = x.current_identity_version_id
    where x.id = c;
  if cur.version <> p_version then raise exception using errcode='23505', message='persona version conflict'; end if;
  if p_fields ?| old_keys and cur.identity_document ? 'body' then
    raise exception using errcode='23505', message='persona is one text now';
  end if;

  doc := cur.identity_document;
  if p_fields ? 'body' then doc := doc - (old_keys || array['pronouns', 'togetherSince']); end if;
  for k, v in select f.key, btrim(f.value #>> '{}', E' \t\r\n') from jsonb_each(p_fields) f loop
    -- Stored in the shape an import gives the same field: a text, or a list of texts.
    doc := case when v = '' then doc - k
      when k in ('body', 'identitySummary', 'speakingStyle', 'dialogueExamples') then doc || jsonb_build_object(k, v)
      else doc || jsonb_build_object(k, jsonb_build_array(v)) end;
  end loop;
  if doc = cur.identity_document then return public.persona_get(c); end if;

  if (select count(*) from public.companion_identities where companion_id = c and created_at > at - interval '1 hour') >= 30 then
    raise exception using errcode='55000', message='too many persona changes';
  end if;
  manifest := jsonb_build_object('editedBy', 'OWNER', 'basedOnVersion', cur.version,
    'fields', (select jsonb_agg(f.key order by f.key) from jsonb_each(p_fields) f));
  hash := encode(sha256(convert_to((jsonb_build_object('companionId', c, 'version', cur.version + 1, 'displayName', cur.display_name,
    'identityDocument', doc, 'sourceManifest', manifest))::text, 'UTF8')), 'hex');
  insert into public.companion_identities(id, owner_id, companion_id, version, display_name, identity_document, source_manifest,
      content_hash, created_by, approved_by_owner_at, supersedes_identity_id)
    values (new_id, o, c, cur.version + 1, cur.display_name, doc, manifest, hash, 'OWNER', at, cur.id);
  update public.companions set current_identity_version_id = new_id, updated_at = at where id = c;
  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id, before_hash, after_hash)
    values (o, c, 'OWNER', o, 'COMPANION_PERSONA_EDITED', 'COMPANION_IDENTITY', new_id, cur.content_hash, hash);
  return public.persona_get(c);
end $function$
;
-- called by: companion_api
