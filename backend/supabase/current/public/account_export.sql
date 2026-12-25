CREATE OR REPLACE FUNCTION public.account_export()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e jsonb := public.account_export_base(); o uuid := companion_private.chat_owner();
begin
  if e is null then return null; end if; -- too many exports this hour
  e := jsonb_set(e, '{community}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'comments', coalesce((select jsonb_agg(m - '{likeCount,likedByMe}'::text[] order by j)
        from jsonb_array_elements(x->'comments') with ordinality b(m, j)), '[]'),
      'likedCommentIds', coalesce((select jsonb_agg(l.comment_id order by l.created_at, l.comment_id)
        from public.community_comment_likes l where l.actor_id = (x->'profile'->>'id')::uuid), '[]')) order by i)
    from jsonb_array_elements(e->'community') with ordinality a(x, i)), '[]'));
  return jsonb_set(e, '{companions}', coalesce((select jsonb_agg(x || jsonb_build_object(
      'days', coalesce((select jsonb_agg(companion_private.day_json(d) order by d.day, d.created_at)
        from companion_private.companion_days d where d.companion_id = (x->>'id')::uuid), '[]'),
      'secretPhrase', (select jsonb_build_object('phrase', s.phrase, 'meaning', s.meaning, 'updatedAt', s.updated_at)
        from companion_private.companion_secrets s where s.companion_id = (x->>'id')::uuid)) order by i)
    from jsonb_array_elements(e->'companions') with ordinality a(x, i)), '[]'))
    || jsonb_build_object('covenantAccepted', coalesce((select jsonb_agg(jsonb_build_object('version', version, 'acceptedAt', accepted_at) order by version)
      from companion_private.covenant_acceptances where owner_id = o), '[]'),
      'legalAccepted', coalesce((select jsonb_agg(jsonb_build_object('key', document, 'version', version, 'acceptedAt', accepted_at) order by accepted_at, document, version)
        from companion_private.legal_acceptances where owner_id = o), '[]'),
      'chatLogConsents', coalesce((select jsonb_agg(jsonb_build_object('importId', import_id, 'version', statement_version, 'consentedAt', consented_at) order by consented_at, import_id)
        from companion_private.chat_log_consents where owner_id = o), '[]'),
      'ownerCity', companion_private.owner_city_json(o),
      'directMessages', companion_private.dm_export(o),
      'birthDate', companion_private.owner_birth_date_json(o)->'birthDate')
    || (select case when count(*) = 0 then '{}'::jsonb else jsonb_build_object('purchases', jsonb_agg(companion_private.billing_purchase_json(b) order by b.purchased_at, b.id)) end
      from companion_private.billing_purchases b where b.owner_id = o);
end $function$
;
-- called by: companion_api
