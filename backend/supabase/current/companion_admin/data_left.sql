CREATE OR REPLACE FUNCTION companion_admin.data_left(p_search text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_find text := nullif(lower(btrim(p_search)), ''); v_days integer := (select keep_days from companion_private.closed_account_policy);
begin
  perform companion_private.data_need('VIEW');
  return (with companions as (
      select c.id, c.owner_id, c.updated_at, o.status as owner_status, exists(select 1 from companion_private.companion_faces(c.id)) as avatar,
        companion_private.companion_is_twin(c.id) as twin, u.email,
        (select i.display_name from public.companion_identities i where i.companion_id = c.id order by i.version desc limit 1) as name,
        (select count(*) from public.companion_identities i where i.companion_id = c.id and i.identity_document <> '{}') as versions
      from public.companions c join public.owners o on o.id = c.owner_id left join auth.users u on u.id = o.auth_user_id
      where companion_private.companion_left(c)),
    found as (select x.*, row_number() over (order by x.updated_at desc, x.id) as n from companions x
      where v_find is null or strpos(lower(x.name), v_find) > 0 or strpos(lower(coalesce(x.email, '')), v_find) > 0 or v_find in (x.id::text, x.owner_id::text)),
    accounts as (
      select o.id, o.display_name, u.email, coalesce(o.closed_at, o.updated_at) as closed_at, a.approved_at, a.approved_by, a.started_at
      from public.owners o left join auth.users u on u.id = o.auth_user_id left join companion_private.account_purges a on a.owner_id = o.id
      where o.status = 'DELETED' and a.finished_at is null),
    closed as (select x.*, row_number() over (order by x.closed_at, x.id) as n from accounts x
      where v_find is null or strpos(lower(coalesce(x.display_name, '')), v_find) > 0 or strpos(lower(coalesce(x.email, '')), v_find) > 0 or v_find = x.id::text)
    select jsonb_build_object('keepDays', v_days,
      'companions', jsonb_build_object('count', (select count(*) from companions), 'more', (select count(*) > 50 from found),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'displayName', f.name, 'ownerId', f.owner_id, 'email', f.email,
          'ownerStatus', f.owner_status, 'deletedAt', f.updated_at, 'versions', f.versions, 'avatar', f.avatar, 'twin', f.twin) order by f.n) from found f where f.n <= 50), '[]')),
      'accounts', jsonb_build_object('count', (select count(*) from accounts), 'more', (select count(*) > 50 from closed),
        'items', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'displayName', c.display_name, 'email', c.email, 'closedAt', c.closed_at,
          'due', c.closed_at + make_interval(days => v_days) <= now(), 'approvedAt', c.approved_at, 'approvedBy', c.approved_by, 'startedAt', c.started_at)
          order by c.n) from closed c where c.n <= 50), '[]')),
      'twins', coalesce((select jsonb_agg(q.item order by q.created_at, q.id) from (
        select t.id, t.created_at, jsonb_build_object('twinId', t.id, 'companionId', c.id, 'ownerId', c.owner_id, 'status', t.status,
          'displayName', (select i.display_name from public.companion_identities i where i.id = c.current_identity_version_id)) as item
        from public.social_twins t join public.companions c on c.id = t.companion_id join public.owners o on o.id = c.owner_id
        where c.status <> 'DELETED' and o.status <> 'DELETED' and companion_private.companion_is_twin(c.id)
        order by t.created_at, t.id limit 100) q), '[]'),
      'oldImports', (select count(*) from companion_private.companion_imports i where companion_private.import_old(i)),
      'files', (select count(*) from companion_private.media_trash),
      'voices', (select count(*) from companion_private.owner_voices v join companion_private.account_purges a on a.owner_id = v.owner_id),
      'recent', coalesce((select jsonb_agg(jsonb_build_object('ownerId', q.owner_id, 'approvedBy', q.approved_by, 'finishedAt', q.finished_at,
          'rows', (select coalesce(sum(value::integer), 0) from jsonb_each_text(q.counts) where key <> 'files'),
          'files', coalesce((q.counts->>'files')::integer, 0)) order by q.finished_at desc)
        from (select * from companion_private.account_purges where finished_at is not null order by finished_at desc limit 20) q), '[]'),
      'people', case when companion_private.data_controller() then coalesce((select jsonb_agg(jsonb_build_object('login', r.rolname,
          'supervisor', pg_catalog.pg_has_role(r.oid, 'companion_admin', 'MEMBER'), 'controller', pg_catalog.pg_has_role(r.oid, 'companion_controller', 'MEMBER'),
          'level', case when pg_catalog.pg_has_role(r.oid, 'companion_controller', 'MEMBER') then 'CLEAR' else coalesce(d.level, 'NONE') end,
          'grantedAt', d.granted_at) order by r.rolname)
        from pg_catalog.pg_roles r left join companion_private.data_access d on d.role_oid = r.oid and d.login = r.rolname
        where r.rolcanlogin and not r.rolsuper and not pg_catalog.pg_has_role(r.oid, (select t.relowner from pg_catalog.pg_class t
            where t.oid = 'companion_private.data_access'::regclass), 'MEMBER')
          and (pg_catalog.pg_has_role(r.oid, 'companion_admin', 'MEMBER') or pg_catalog.pg_has_role(r.oid, 'companion_support', 'MEMBER'))), '[]') end));
end $function$
;
-- called by: companion_admin, companion_support
