CREATE OR REPLACE FUNCTION public.chat_send(p_chat uuid, p_body text, p_mentions uuid[], p_key text, p_images jsonb DEFAULT NULL::jsonb, p_share jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
  v_mentions uuid[] := array(select unnest(p_mentions)); -- a plain list, like chat_open
  v_images jsonb := case when p_images is null or jsonb_typeof(p_images) = 'null' then '[]'::jsonb else p_images end;
  v_paths text[]; v_body text := btrim(p_body); v_share jsonb;
begin
  c := companion_private.chat_for(p_chat);
  if jsonb_typeof(v_images) <> 'array' or jsonb_array_length(v_images) > 4
    or exists(select 1 from jsonb_array_elements(v_images) e where jsonb_typeof(e) <> 'object'
      or jsonb_typeof(e->'path') is distinct from 'string' or not public.media_is_chat(e->>'path')
      or coalesce(e->>'width', '1') !~ '^[1-9][0-9]{0,4}$' or coalesce(e->>'height', '1') !~ '^[1-9][0-9]{0,4}$') then
    raise exception using errcode='22023', message='invalid message';
  end if;
  v_paths := array(select e->>'path' from jsonb_array_elements(v_images) with ordinality t(e, n) order by n);
  v_share := companion_private.share_input(p_share, companion_private.owner_human_actor(c.owner_id));
  -- Pictures can go without words; so can a share.
  if cardinality(v_paths) > 0 and (v_body is null or v_body !~ '\S') then v_body := '[图片]'; end if;
  if v_share is not null and (v_body is null or v_body !~ '\S') then v_body := '[分享]'; end if;
  if v_body is null or v_body !~ '\S' or char_length(v_body) > 2000 or p_key is null or p_key !~ '^[a-f0-9]{64}$'
    or cardinality(v_mentions) > 8 or (select count(distinct x) from unnest(v_mentions) x where x is not null) <> cardinality(v_mentions)
    or exists(select 1 from unnest(v_mentions) x where not exists(
      select 1 from companion_private.chat_members where chat_id = c.id and companion_id = x))
    or (select count(distinct x) from unnest(v_paths) x) <> cardinality(v_paths) then
    raise exception using errcode='22023', message='invalid message';
  end if;
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if found then
    if m.body is distinct from v_body or m.mentions <> v_mentions
      or v_paths <> array(select i.object_name from companion_private.chat_images i where i.message_id = m.id order by i.position)
      or m.share_kind is distinct from v_share->>'kind' or m.share_post_id is distinct from (v_share->>'postId')::uuid
      or m.share_comment_id is distinct from (v_share->>'commentId')::uuid then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
  end if;
  if (select count(*) from companion_private.chat_messages x join companion_private.chats y on y.id = x.chat_id
      where y.owner_id = c.owner_id and x.companion_id is null and x.created_at > now() - interval '1 hour') >= 300 then
    raise exception using errcode='55000', message='chat message limit reached';
  end if;
  if cardinality(v_paths) > 0 then
    -- Files this Owner uploaded, each on no message yet.
    if exists(select 1 from unnest(v_paths) x where exists(select 1 from companion_private.chat_images i where i.object_name = x)
        or not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = x
          and f.owner_id::text = (select auth.uid())::text)) then
      raise exception using errcode='22023', message='invalid message';
    end if;
    if companion_private.chat_images_used() + cardinality(v_paths) > (select q.daily_images from companion_private.chat_quota q) then
      raise exception using errcode='55000', message='image limit reached';
    end if;
  end if;
  insert into companion_private.chat_messages(chat_id, body, mentions, status, key_hash, shown_at,
      share_kind, share_post_id, share_comment_id)
    values (c.id, v_body, v_mentions, 'SENT', p_key, now(),
      v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid) returning * into m;
  insert into companion_private.chat_images(object_name, message_id, position, width, height)
    select e->>'path', m.id, n, (e->>'width')::integer, (e->>'height')::integer
    from jsonb_array_elements(v_images) with ordinality t(e, n);
  -- The Owner spoke: Companions stop answering each other, including what they had not shown yet.
  perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
    where x.chat_id = c.id and x.reply_to = 'COMPANION' and x.status = 'PENDING' and x.compute_tx is not null;
  delete from companion_private.chat_messages where chat_id = c.id and reply_to = 'COMPANION'
    and (status = 'PENDING' or shown_at > now());
  -- must: one-to-one, @mentioned, or ACTIVE. may: NORMAL with no mention. QUIET: not queued.
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional, typing_at)
  select c.id, mm.companion_id, 'PENDING', 'OWNER', not k.must,
    case when k.must then now() + companion_private.chat_seconds(1 + 2 * random()) end
  from companion_private.chat_members mm
  left join companion_private.chat_settings s on s.companion_id = mm.companion_id
  cross join lateral (select coalesce(s.group_activity, 'NORMAL') as activity) a
  cross join lateral (select c.direct_companion_id is not null or mm.companion_id = any(v_mentions)
    or (cardinality(v_mentions) = 0 and a.activity = 'ACTIVE') as must) k
  where mm.chat_id = c.id and companion_private.chat_companion_ok(c.owner_id, mm.companion_id)
    and (k.must or (cardinality(v_mentions) = 0 and a.activity = 'NORMAL'));
  update companion_private.chats set active_at = now() where id = c.id returning * into c;
  return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
end $function$
;
-- called by: companion_api
