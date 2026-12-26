CREATE OR REPLACE FUNCTION companion_admin.deleted_companion_read(p_companion uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.companions%rowtype;
begin
  perform companion_private.data_need('VIEW');
  select * into c from public.companions where id = p_companion and status = 'DELETED';
  if not found then raise exception using errcode='P0001', message='deleted companion not found'; end if;
  perform companion_private.admin_note('READ_DELETED_COMPANION', 'COMPANION', c.id::text, c.owner_id, p_reason);
  return jsonb_build_object('id', c.id, 'ownerId', c.owner_id, 'deletedAt', c.updated_at, 'avatar', exists(select 1 from companion_private.companion_faces(c.id)),
    'personas', coalesce((select jsonb_agg(jsonb_build_object('version', i.version, 'displayName', i.display_name, 'createdAt', i.created_at,
      'document', i.identity_document) order by i.version desc) from public.companion_identities i where i.companion_id = c.id), '[]'),
    'profiles', coalesce((select jsonb_agg(jsonb_build_object('version', p.version, 'displayName', p.display_name, 'handle', p.handle,
      'document', p.public_document) order by p.version desc) from public.social_personas p where p.companion_id = c.id), '[]'),
    'imports', coalesce((select jsonb_agg(jsonb_build_object('field', q.field, 'value', q.value) order by q.created_at, q.n) from (
      select i.created_at, x.n, x.value->>'field' as field, x.value->'value' as value
        from companion_private.companion_imports i, jsonb_array_elements(i.normalized_draft->'candidates') with ordinality x(value, n)
        where i.companion_id = c.id and i.from_before and x.value ? 'value'
      union all
      select i.created_at, 1000000, f.finding_type, to_jsonb(f.safe_preview) from companion_private.companion_imports i
        join companion_private.import_findings f on f.import_id = i.id and f.safe_preview is not null
        where i.companion_id = c.id and i.from_before) q), '[]'));
end $function$
;
-- called by: companion_admin, companion_support
