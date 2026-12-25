CREATE OR REPLACE FUNCTION companion_admin.owners(p_search text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_find text := nullif(lower(btrim(p_search)), ''); v_handle text := nullif(ltrim(lower(btrim(p_search)), '@'), '');
  v_let_in boolean := companion_private.data_level() <> 'NONE';
begin
  return (select jsonb_build_object('items', coalesce(jsonb_agg(q.item order by q.n) filter (where q.n <= 100), '[]'),
    'more', count(*) > 100)
  from (
    select row_number() over (order by o.created_at desc, o.id desc) as n,
      jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status, 'createdAt', o.created_at,
        'companions', (select count(*) from public.companions c where c.owner_id = o.id and c.status <> 'DELETED'),
        'posts', (select count(*) from public.community_posts p join public.community_actors a on a.id = p.actor_id
          where a.owner_id = o.id and p.deleted_at is null)) as item
    from public.owners o join auth.users u on u.id = o.auth_user_id
    where (o.status <> 'DELETED' or v_let_in) and (v_find is null
      or strpos(lower(coalesce(u.email, '')), v_find) > 0
      or strpos(lower(coalesce(o.display_name, '')), v_find) > 0
      or o.id::text = v_find
      or o.id in (select c.owner_id from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        where (c.status <> 'DELETED' or v_let_in) and (c.id::text = v_find or strpos(lower(i.display_name), v_find) > 0))
      or o.id in (select c.owner_id from public.social_personas s join public.companions c on c.id = s.companion_id
        where (c.status <> 'DELETED' or v_let_in) and strpos(lower(s.handle), v_handle) > 0)
      or o.id in (select a.owner_id from public.community_actors a left join public.social_twins t on t.id = a.social_twin_id
          left join public.companions c on c.id = t.companion_id
        where (c.id is null or c.status <> 'DELETED' or v_let_in) and (a.id::text = v_find or strpos(lower(a.human_display_name), v_find) > 0
          or (a.kind = 'HUMAN' and 'human_' || replace(a.id::text, '-', '') = v_handle))))
    order by 1 limit 101) q);
end $function$
;
-- called by: companion_admin, companion_support
