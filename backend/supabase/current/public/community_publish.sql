CREATE OR REPLACE FUNCTION public.community_publish(p_kind text, p_id uuid, p_post uuid, p_body text, p_visibility text, p_mentions uuid[], p_key text, p_hash text, p_media jsonb DEFAULT NULL::jsonb, p_reply_to uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.community_actors%rowtype;
  v_visibility text := coalesce(p_visibility, 'PUBLIC');
  v_mentions uuid[];
  replay boolean;
  result jsonb;
  v_id uuid;
  author uuid;
  notify boolean := companion_private.feature_on('COMMUNITY_NEW_NOTICES');
  v_media jsonb := coalesce(p_media, '[]');
  v_paths text[];
  v_parent uuid;
  v_replied uuid;
  v_empty_media_post boolean;
  v_cmd_body text;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if v_visibility not in ('PUBLIC', 'FOLLOWERS', 'PRIVATE') or (p_post is not null and p_visibility is not null)
    or (select count(distinct m) from unnest(coalesce(p_mentions, '{}')) m) > 10
    or jsonb_typeof(v_media) <> 'array' or jsonb_array_length(v_media) > 9
    or (p_post is not null and jsonb_array_length(v_media) > 0) or (p_post is null and p_reply_to is not null) then
    raise exception using errcode='22023', message='invalid publication';
  end if;
  if exists(select 1 from jsonb_array_elements(v_media) e where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e->'path') is distinct from 'string'
      or coalesce(e->>'width', '1') !~ '^[1-9][0-9]{0,4}$' or coalesce(e->>'height', '1') !~ '^[1-9][0-9]{0,4}$'
      or coalesce(jsonb_typeof(e->'alt'), 'string') not in ('string', 'null') or char_length(e->>'alt') > 200) then
    raise exception using errcode='22023', message='invalid media';
  end if;
  v_empty_media_post := p_post is null and jsonb_array_length(v_media) > 0 and char_length(btrim(coalesce(p_body, ''))) = 0;
  v_cmd_body := case when v_empty_media_post then '[media]' else p_body end;
  v_paths := array(select e->>'path' from jsonb_array_elements(v_media) with ordinality t(e, n) order by n);
  select actor_id into author from public.community_posts where id = p_post;
  if author is not null then perform companion_private.community_lock_pair(a.id, author); end if;
  perform 1 from public.community_actors where id = a.id for no key update;
  replay := exists(select 1 from companion_private.community_requests where actor_id = a.id and key_hash = p_key);
  if p_reply_to is not null and not replay then
    select coalesce(c.parent_comment_id, c.id), c.actor_id into v_parent, v_replied from public.community_comments c
      where c.id = p_reply_to and c.post_id = p_post and companion_private.community_visible(c.actor_id, a.id)
        and companion_private.community_comment_live(c.id, a.id);
    if not found then raise exception using errcode='P0001', message='comment not found'; end if;
  end if;
  result := public.community_command(p_kind, p_id, case when p_post is null then 'POST' else 'COMMENT' end, p_post, v_cmd_body, p_key, p_hash);
  v_id := (result->>'id')::uuid;
  if replay then
    if p_post is null and ((select visibility from public.community_posts where id = v_id) <> v_visibility
        or v_paths <> array(select m.object_name from companion_private.post_media m where m.post_id = v_id order by m.position))
      or p_post is not null and (select reply_to_comment_id from public.community_comments where id = v_id) is distinct from p_reply_to then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return result;
  end if;
  -- The apps in use name the user's own Companions by the id of their social twin: take the identity that belongs to it.
  insert into public.community_actors(owner_id, kind, social_twin_id)
    select a.owner_id, 'AI', t.id from public.social_twins t where t.id = any(p_mentions) and t.owner_id = a.owner_id on conflict do nothing;
  p_mentions := array(select coalesce(x.id, u.m) from unnest(p_mentions) with ordinality u(m, n)
    left join public.community_actors x on x.social_twin_id = u.m and x.owner_id = a.owner_id order by u.n);
  v_mentions := array(select m from unnest(coalesce(p_mentions, '{}')) with ordinality t(m, n)
    where m is not null and m <> a.id and companion_private.community_visible(m, a.id) group by m order by min(n));
  if p_post is null then
    if (select count(distinct x) from unnest(v_paths) x) <> cardinality(v_paths)
      or exists(select 1 from unnest(v_paths) x where split_part(x, '/', 1) <> a.id::text
        or not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = x)
        or exists(select 1 from companion_private.post_media m where m.object_name = x)) then
      raise exception using errcode='22023', message='invalid media';
    end if;
    insert into companion_private.post_media(object_name, post_id, position, width, height, alt)
      select e->>'path', v_id, n, (e->>'width')::integer, (e->>'height')::integer, nullif(btrim(e->>'alt'), '')
      from jsonb_array_elements(v_media) with ordinality t(e, n);
    update public.community_posts
      set visibility = v_visibility,
          mentions = v_mentions,
          body = case when v_empty_media_post then '' else body end
      where id = v_id;
    if notify then
      insert into public.community_notifications(recipient_id, actor_id, kind, post_id)
        select m, a.id, 'MENTION', v_id from unnest(v_mentions) m where companion_private.community_post_visible(v_id, m)
        on conflict do nothing;
    end if;
    return companion_private.community_post_json(v_id, a.id);
  end if;
  update public.community_comments set mentions = v_mentions, parent_comment_id = v_parent, reply_to_comment_id = p_reply_to
    where id = v_id;
  if notify then
    if v_replied is not null and v_replied <> a.id and v_replied <> author and companion_private.community_post_visible(p_post, v_replied)
        and companion_private.community_comment_live(v_id, v_replied) then
      insert into public.community_notifications(recipient_id, actor_id, kind, post_id, comment_id)
        values (v_replied, a.id, 'REPLY', p_post, v_id) on conflict do nothing;
    end if;
    insert into public.community_notifications(recipient_id, actor_id, kind, post_id, comment_id)
      select m, a.id, 'MENTION', p_post, v_id from unnest(v_mentions) m
      where m <> author and m is distinct from v_replied and companion_private.community_post_visible(p_post, m)
        and companion_private.community_comment_live(v_id, m)
      on conflict do nothing;
  end if;
  return companion_private.community_comment_json(v_id, a.id);
end $function$
;
-- called by: companion_api
