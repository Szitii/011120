CREATE OR REPLACE FUNCTION companion_admin.picture_page(p_removed boolean DEFAULT false, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_name text DEFAULT NULL::text, p_fine boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare items jsonb; n integer; last_item jsonb;
begin
  if (p_at is null) <> (p_name is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  if p_removed then
    select coalesce(jsonb_agg(jsonb_build_object('name', r.object_name, 'postId', r.post_id, 'at', r.reviewed_at, 'removedBy', r.reviewed_by,
        'gone', exists(select 1 from public.companions c where c.id = r.companion_id and c.status = 'DELETED'),
        'owner', jsonb_build_object('id', o.id, 'displayName', o.display_name)) order by r.reviewed_at desc, r.object_name), '[]') into items
      from (select * from companion_private.picture_reviews w where w.outcome = 'REMOVED' and not companion_private.data_hidden(w.owner_id)
          and ((select companion_private.data_level()) <> 'NONE' or not exists(select 1 from public.companions c where c.id = w.companion_id and c.status = 'DELETED'))
          -- Of a deleted Companion's only what is still there to be dealt with.
          and (w.post_id is not null or not exists(select 1 from public.companions c where c.id = w.companion_id and c.status = 'DELETED')
            or w.object_name in (select companion_private.companion_faces(w.companion_id)))
        and (w.post_id is null or exists(select 1 from companion_private.post_media m where m.object_name = w.object_name and m.review_status = 'REMOVED'))
        order by w.reviewed_at desc, w.object_name limit 48) r
      join public.owners o on o.id = r.owner_id;
    return jsonb_build_object('items', items, 'next', null);
  end if;
  if p_fine then
    select coalesce(jsonb_agg(jsonb_build_object('name', r.object_name, 'at', r.reviewed_at, 'passedBy', r.reviewed_by, 'shown', x.object_name is not null, 'postId', x.post_id,
        'body', (select p.body from public.community_posts p where p.id = x.post_id),
        'author', case when x.object_name is not null then companion_private.admin_actor_json(x.actor_id) end) order by r.reviewed_at desc, r.object_name desc), '[]') into items
      from (select * from companion_private.picture_reviews w where w.outcome = 'FINE' and (p_at is null or (w.reviewed_at, w.object_name) < (p_at, p_name))
        order by w.reviewed_at desc, w.object_name desc limit 25) r
      left join lateral (select * from companion_private.public_pictures v where v.object_name = r.object_name offset 0) x on true;
  else
    select coalesce(jsonb_agg(jsonb_build_object('name', q.object_name, 'postId', q.post_id, 'at', q.created_at,
        'body', (select p.body from public.community_posts p where p.id = q.post_id),
        'author', companion_private.admin_actor_json(q.actor_id)) order by q.created_at desc, q.object_name desc), '[]') into items
      from (select * from companion_private.pictures_waiting w where p_at is null or (w.created_at, w.object_name) < (p_at, p_name)
        order by w.created_at desc, w.object_name desc limit 25) q;
  end if;
  n := jsonb_array_length(items);
  if n > 24 then items := items - 24; end if;
  last_item := items->23;
  if p_fine then
    select coalesce(jsonb_agg(i.item - 'shown' order by i.n), '[]') into items from jsonb_array_elements(items) with ordinality i(item, n) where (i.item->>'shown')::boolean;
  end if;
  return jsonb_build_object('items', items, 'next', case when n > 24 then jsonb_build_object('at', last_item->>'at', 'name', last_item->>'name') end);
end $function$
;
-- called by: companion_admin, companion_support
