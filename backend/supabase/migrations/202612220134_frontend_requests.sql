begin;

-- What the app asked for in #251, #263 and #237.
--
-- 1. day_update: a day of the Owner's own is changed in place (#251). The app had to add a new one
--    and delete the old one, which cannot be done with 20 of them and left two when the delete failed.
-- 2. community_liked: the posts an identity likes, newest like first (#263).
-- 3. support_read takes the last message the Owner has seen (#263). It marked everything up to now,
--    also a message that came in after the app had loaded the page. Without a message: as before.
-- 4. agent_key_resolve tells the Companion's name, so a local agent's reply is cleaned of
--    "【name】" in front like every other reply (#237).

-- Only what is given is changed (null: as it was). The row keeps its id, its place in the 20 and
-- createdAt, and the same change made twice is the same. Marriages are not the Owner's own days.
create function public.day_update(p_companion uuid, p_day uuid, p_title text, p_date date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c uuid := companion_private.locked_companion(p_companion); v_title text := btrim(p_title); d companion_private.companion_days%rowtype;
begin
  if (p_title is null and p_date is null) or v_title !~ '\S' or char_length(v_title) > 20
    or p_date < date '1900-01-01' or p_date > companion_private.home_today(c) + 3650 then
    raise exception using errcode='22023', message='invalid day';
  end if;
  update companion_private.companion_days set title = coalesce(v_title, title), day = coalesce(p_date, day)
    where id = p_day and companion_id = c and kind = 'CUSTOM' returning * into d;
  if not found then raise exception using errcode='P0001', message='day not found'; end if;
  return companion_private.day_json(d);
end $$;

-- As community_bookmarks (0090): each a post as the feed shows it, plus likedAt. A post that went
-- out of sight is left out, checked on every read; the cursor is "likedAt|post id".
create function public.community_liked(p_kind text, p_id uuid, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; items jsonb;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid community page'; end if;
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.post_id desc), '[]') into items from (
    select l.created_at, l.post_id, companion_private.community_post_json(l.post_id, a.id) || jsonb_build_object('likedAt', l.created_at) item
    from public.community_likes l
    where l.actor_id = a.id and companion_private.community_post_visible(l.post_id, a.id)
      and (p_before_at is null or (l.created_at, l.post_id) < (p_before_at, p_before_id))
    order by l.created_at desc, l.post_id desc limit 21) q;
  return companion_private.community_page(items, 'likedAt', 'id');
end $$;

-- The Owner has read up to that message or announcement (one withdrawn since counts too), or
-- everything so far without one. Never backwards. Answers what is still unread.
drop function public.support_read();
create function public.support_read(p_message uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner(); f uuid := companion_private.support_of(o); v_at timestamptz := now();
begin
  if p_message is not null then
    select x.created_at into v_at from (
      select m.created_at from companion_private.feedback_messages m where m.id = p_message and m.feedback_id = f
      union all
      select a.created_at from companion_private.announcements a where a.id = p_message) x;
    if not found then raise exception using errcode='P0001', message='message not found'; end if;
  end if;
  update companion_private.feedback set owner_read_at = greatest(owner_read_at, v_at) where id = f;
  return jsonb_build_object('unread', companion_private.support_unread(o));
end $$;

-- As in 0053, plus companionName.
create or replace function public.agent_key_resolve(p_token_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; v_subject uuid; v_name text;
begin
  select x.* into k from companion_private.agent_keys x
    join public.companions c on c.id = x.companion_id and c.status = 'ACTIVE'
    where x.token_hash = p_token_hash and x.revoked_at is null and x.expires_at > now();
  if not found then return null; end if;
  select auth_user_id into v_subject from public.owners where id = k.owner_id and status = 'ACTIVE';
  if v_subject is null then return null; end if;
  select v.display_name into v_name from public.companions c join public.companion_identities v on v.id = c.current_identity_version_id
    where c.id = k.companion_id;
  update companion_private.agent_keys set last_used_at = now()
    where id = k.id and (last_used_at is null or last_used_at < now() - interval '1 minute');
  return jsonb_build_object('keyId', k.id, 'ownerId', k.owner_id, 'subject', v_subject, 'companionId', k.companion_id,
    'companionName', v_name, 'scopes', to_jsonb(k.scopes));
end $$;

revoke all on function public.day_update(uuid, uuid, text, date), public.community_liked(text, uuid, timestamptz, uuid),
  public.support_read(uuid) from public, anon, authenticated;
grant execute on function public.day_update(uuid, uuid, text, date), public.community_liked(text, uuid, timestamptz, uuid),
  public.support_read(uuid) to authenticated;

insert into companion_private.schema_migrations(name) values ('202612220134_frontend_requests');
commit;
