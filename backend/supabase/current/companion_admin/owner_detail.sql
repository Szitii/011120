CREATE OR REPLACE FUNCTION companion_admin.owner_detail(p_owner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when companion_private.data_hidden(o.id) then jsonb_build_object('hidden', true,
    'owner', jsonb_build_object('id', o.id, 'email', null, 'displayName', null, 'status', o.status, 'createdAt', o.created_at,
      'birthDate', null, 'minor', false), 'companions', '[]'::jsonb, 'posts', '[]'::jsonb, 'comments', '[]'::jsonb)
  else (select jsonb_build_object('hidden', false,
    'owner', jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status,
      'createdAt', o.created_at) || companion_private.owner_birth_date_json(o.id),
    'companions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'displayName', i.display_name,
        'twinId', t.id, 'twinStatus', t.status, 'actorId', a.id) order by c.created_at, c.id)
      from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        left join public.social_twins t on t.companion_id = c.id
        left join public.community_actors a on a.social_twin_id = t.id
      where c.owner_id = o.id and (c.status <> 'DELETED' or (select companion_private.data_level()) <> 'NONE')), '[]'),
    'posts', p.p->'items', 'postsNext', p.p->'next', 'comments', c.c->'items', 'commentsNext', c.c->'next',
    'supportId', (select f.id from companion_private.feedback f where f.owner_id = o.id
      and exists(select 1 from companion_private.feedback_messages m where m.feedback_id = f.id)))
    from companion_private.owner_content_page(o.id, 'POST') p(p), companion_private.owner_content_page(o.id, 'COMMENT') c(c)) end
  from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = p_owner
$function$
;
-- called by: companion_admin, companion_support
