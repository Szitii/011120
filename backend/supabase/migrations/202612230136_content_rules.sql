begin;

-- 内容安全: what the content rules found, and the pictures others can see that nobody has looked at yet.
--
-- 1. content_hits. The API server reads every text that comes in or goes out against fixed rules
--    (backend/src/content/rules.ts) and notes each hit here: when, where the text stood, which rule,
--    what was done, and the id of the message, post, entry... it became, when it became one. Never the
--    words, nor a part of them. Whose it was is not kept of a text that is merely counted, unless it is
--    a post or a comment: it is an allowed one, and nobody needs a list of who says such things in private.
--    (Its id still leads to the message, and through it to the Owner, until the message is deleted.)
--    Rows are kept 180 days: a new one clears the old ones away, and the console shows none older.
--    A program that tries again and again must fill neither table nor page. A text with an id is counted
--    once, and a reply only when there is such a message (a local agent names it itself). A refused text
--    has no id: about 50 of a kind are noted of one Owner in 24 hours. Nor has a counted one that is saved
--    in its place, a persona or a form of address: as the row does not say whose it is, one of a kind and
--    place is counted a minute, over all Owners.
-- 2. chat_crisis_refused. A message the rules refuse is not stored and no Companion answers it. When
--    it also shows thoughts of suicide or self-harm (0124), the team still sees that, and the Owner
--    still gets the help lines. (Stored messages are bounded by how many an Owner may send; these by 5
--    an hour of a level, and the one that sends the help lines is always written.)
-- 3. Pictures. The pictures of a public post, and of one for followers (anybody can follow, nobody is
--    asked), and the uploaded avatars of public identities can be seen by others as soon as they are
--    up. The console lists the ones no operator has looked at, newest first; an operator says "fine"
--    or takes one down, and can put it back. Looking works as for a
--    reported picture (0091): the console's reviewer sign-in may read that one file for ten minutes.
--    A file is looked at again when it was put up after it was last looked at (an avatar's file can be
--    deleted and another put up under its name). An avatar taken down cannot be chosen again.
--
-- The console functions are for 主管 and 客服 alike. "没问题", taking down and putting back are in the
-- console's log with the operator and the reason; a 客服 cannot put back what a 主管 took down (0096).

-- ---------- 1. what the rules found ----------

create table companion_private.content_hits (
  id uuid primary key default gen_random_uuid(),
  -- Null for a text of private life that was only counted (content_note).
  owner_id uuid references public.owners(id) on delete cascade,
  -- The same list as Surface in backend/src/content/guard.ts.
  surface text not null check (surface in ('CHAT', 'VOICE', 'REPLY', 'GROUP_NAME', 'DM', 'POST', 'COMMENT', 'COMPANION_POST', 'PROFILE',
    'PERSONA', 'MEMORY', 'KNOWLEDGE', 'SKILL', 'IMPORT', 'DIARY', 'LIFE', 'OTHER')),
  category text not null check (category in ('MINOR_SEXUAL', 'ILLEGAL', 'SEXUAL_EXPLICIT')),
  outcome text not null check (outcome in ('REFUSED', 'REPLACED', 'DROPPED', 'COUNTED')),
  item_id uuid,
  created_at timestamptz not null default now()
);
create index content_hits_at on companion_private.content_hits(created_at desc);
create index content_hits_owner on companion_private.content_hits(owner_id, created_at desc);
-- A retried request is the same message: counted once.
create unique index content_hits_once on companion_private.content_hits(item_id, surface, category) where item_id is not null;
alter table companion_private.content_hits enable row level security;
alter table companion_private.content_hits force row level security;
revoke all on companion_private.content_hits from public, anon, authenticated;

-- Server only: whether explicit sexual text between adults is stopped (the operators' switch).
create function public.content_sexual_block()
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.feature_on('CONTENT_SEXUAL_BLOCK')
$$;

-- Server only: a text of the signed-in Owner's, or of one of their Companions, broke a rule.
create function public.content_note(p_surface text, p_category text, p_outcome text, p_item uuid)
returns void language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  delete from companion_private.content_hits where created_at < now() - interval '180 days';
  if p_outcome = 'REFUSED' and (select count(*) from companion_private.content_hits h where h.owner_id = o and h.outcome = 'REFUSED'
        and h.category = p_category and h.created_at > now() - interval '24 hours') >= 50
    or p_outcome = 'COUNTED' and p_item is null and exists(select 1 from companion_private.content_hits h where h.outcome = 'COUNTED' and h.item_id is null
        and h.surface = p_surface and h.category = p_category and h.created_at > now() - interval '1 minute')
    or p_surface = 'REPLY' and not exists(select 1 from companion_private.chat_messages m where m.id = p_item) then return; end if;
  insert into companion_private.content_hits(owner_id, surface, category, outcome, item_id)
    values (case when p_outcome <> 'COUNTED' or p_surface in ('POST', 'COMMENT', 'COMPANION_POST') then o end, p_surface, p_category, p_outcome, p_item)
    on conflict (item_id, surface, category) where item_id is not null do nothing;
end $$;

-- ---------- 2. a crisis in a message that was refused ----------

-- Server only: as chat_crisis_note (0124), for a message that is not stored. Returns { recorded, notified }.
-- Beyond 5 an hour nothing is recorded, counted by level: hopelessness must not use up the room of a clear intent.
create function public.chat_crisis_refused(p_chat uuid, p_level text, p_category text, p_notice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype; f uuid; v_notify boolean;
begin
  select * into c from companion_private.chats where id = p_chat and owner_id = o;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  -- One at a time per Owner, so two messages cannot both send the notice.
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  v_notify := p_level = 'HIGH' and nullif(btrim(coalesce(p_notice, '')), '') is not null
    and not exists(select 1 from companion_private.crisis_events x where x.owner_id = o and x.notified and x.created_at > now() - interval '24 hours');
  if not v_notify and (select count(*) from companion_private.crisis_events x where x.owner_id = o and x.message_id is null and x.level = p_level
      and x.created_at > now() - interval '1 hour') >= 5 then return jsonb_build_object('recorded', false, 'notified', false); end if;
  insert into companion_private.crisis_events(owner_id, chat_id, companion_id, level, category, notified)
    values (o, c.id, c.direct_companion_id, p_level, p_category, v_notify);
  if v_notify then
    insert into companion_private.feedback_messages(feedback_id, author, operator, body)
      values (f, 'NOTICE', 'system', companion_private.feedback_body(p_notice));
    update companion_private.feedback set updated_at = now() where id = f;
  end if;
  return jsonb_build_object('recorded', true, 'notified', v_notify);
end $$;

-- ---------- 3. pictures others can see ----------

create table companion_private.picture_reviews (
  object_name text primary key,
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- Where the picture was: on a post, else the avatar of this Companion, else (both null) the Owner's own.
  post_id uuid references public.community_posts(id) on delete cascade,
  companion_id uuid references public.companions(id) on delete cascade,
  outcome text not null check (outcome in ('FINE', 'REMOVED')),
  reviewed_by text not null default session_user,
  reviewed_at timestamptz not null default now()
);
create index picture_reviews_owner on companion_private.picture_reviews(owner_id);
create index picture_reviews_post on companion_private.picture_reviews(post_id) where post_id is not null;
create index picture_reviews_companion on companion_private.picture_reviews(companion_id) where companion_id is not null;
create index picture_reviews_removed on companion_private.picture_reviews(reviewed_at desc) where outcome = 'REMOVED';
alter table companion_private.picture_reviews enable row level security;
alter table companion_private.picture_reviews force row level security;
revoke all on companion_private.picture_reviews from public, anon, authenticated;

-- The console opens a picture outside of any report too.
alter table companion_private.media_review_grants alter column report_id drop not null;

-- Every picture others in the community can see now, or see once they follow its author: the shown pictures
-- of posts that are not the author's alone, and the uploaded avatars of people and of public Companions.
-- One row a file (a file can be the avatar of two).
create view companion_private.public_pictures as
  select distinct on (x.object_name) x.* from (
    select m.object_name, p.actor_id, a.owner_id, m.post_id, null::uuid as companion_id, m.created_at
      from companion_private.post_media m
      join public.community_posts p on p.id = m.post_id and p.deleted_at is null and p.visibility <> 'PRIVATE'
      join public.community_actors a on a.id = p.actor_id
      where m.review_status = 'VISIBLE' and companion_private.community_profile_available(p.actor_id, null)
    union all
    select 'avatar/' || substr(o.avatar_url, 8), a.id, o.id, null, null, f.created_at
      from public.owners o join public.community_actors a on a.owner_id = o.id and a.kind = 'HUMAN'
      join storage.objects f on f.bucket_id = 'media' and f.name = 'avatar/' || substr(o.avatar_url, 8)
      where o.avatar_url like 'upload:%' and o.status = 'ACTIVE'
    union all
    select 'avatar/' || substr(c.avatar, 8), a.id, c.owner_id, null, c.id, f.created_at
      from public.companions c join public.social_twins t on t.companion_id = c.id
      join public.community_actors a on a.social_twin_id = t.id
      join storage.objects f on f.bucket_id = 'media' and f.name = 'avatar/' || substr(c.avatar, 8)
      where c.avatar like 'upload:%' and companion_private.community_profile_available(a.id, null)) x
  order by x.object_name, x.created_at desc;
create view companion_private.pictures_waiting as
  select x.* from companion_private.public_pictures x
  where not exists(select 1 from companion_private.picture_reviews r where r.object_name = x.object_name and r.reviewed_at >= x.created_at);
revoke all on companion_private.public_pictures, companion_private.pictures_waiting from public, anon, authenticated;

-- As in 0082, and not a picture an operator took down.
create or replace function companion_private.avatar_mine(p_avatar text)
returns boolean language sql stable security definer set search_path='' as $$
  select p_avatar is null or p_avatar like 'preset:%' or (exists(select 1 from storage.objects f
    where f.bucket_id = 'media' and f.name = 'avatar/' || substr(p_avatar, 8)
      and f.owner_id::text = (select auth.uid())::text)
    and not exists(select 1 from companion_private.picture_reviews r
      where r.object_name = 'avatar/' || substr(p_avatar, 8) and r.outcome = 'REMOVED'))
$$;

-- As in 0120, and an avatar that was taken down says so.
create or replace function companion_private.penalty_text(l companion_private.admin_log)
returns text language sql stable security definer set search_path='' as $$
  select case l.action
    when 'SUSPEND_OWNER' then '你的账号已被暂停使用：现在除了"意见反馈"，其它功能都用不了。'
    when 'SUSPEND_TWIN' then '你的家机「' || coalesce((select i.display_name from public.social_twins t join public.companions c on c.id = t.companion_id
        join public.companion_identities i on i.id = c.current_identity_version_id where t.id::text = l.target_id), '') ||
      '」的社区账号已被停用：它不能在社区发帖、评论，别人也看不到它。和你的私聊不受影响。'
    when 'REMOVE_POST' then '你（或你的家机）的一条帖子已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    when 'REMOVE_COMMENT' then '你（或你的家机）的一条评论已被移除：「' || left(coalesce(l.detail->>'body', ''), 40) ||
      case when char_length(coalesce(l.detail->>'body', '')) > 40 then '……' else '' end || '」'
    when 'RESOLVE_CHAT_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私聊内容我们已经看过并做了处理。'
      else '你举报的私聊内容我们已经看过，这次没有发现需要处理的问题。' end
    when 'RESOLVE_DM_REPORT' then case l.detail->>'resolution'
      when 'HANDLED' then '你举报的私信我们已经看过并做了处理。'
      else '你举报的私信我们已经看过，这次没有发现需要处理的问题。' end
    when 'REMOVE_IMAGE' then case when public.media_is_avatar(l.target_id)
      then '你（或你的家机）上传的头像已被移除，不能再用这张图，可以换一张。'
      else '你（或你的家机）的一条帖子里有一张图片已被隐藏，帖子的文字和其它图片不受影响。' end
  end
$$;

-- What the sidebar counts (100 stands for "100 or more").
create function companion_admin.pictures_pending()
returns integer language sql stable security definer set search_path='' as $$
  select count(*)::integer from (select 1 from companion_private.pictures_waiting limit 100) q
$$;

-- The pictures nobody has looked at, newest first, 24 a page after the cursor (createdAt, name); or
-- (p_removed) the 48 taken down last and still down (a post's picture can also be put back from its
-- report, 0091). With each: whose, and the post it is on.
create function companion_admin.picture_page(p_removed boolean default false, p_at timestamptz default null, p_name text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; n integer;
begin
  if (p_at is null) <> (p_name is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  if p_removed then
    select coalesce(jsonb_agg(jsonb_build_object('name', r.object_name, 'postId', r.post_id, 'at', r.reviewed_at, 'removedBy', r.reviewed_by,
        'owner', jsonb_build_object('id', o.id, 'displayName', o.display_name)) order by r.reviewed_at desc, r.object_name), '[]') into items
      from (select * from companion_private.picture_reviews w where w.outcome = 'REMOVED'
        and (w.post_id is null or exists(select 1 from companion_private.post_media m where m.object_name = w.object_name and m.review_status = 'REMOVED'))
        order by w.reviewed_at desc, w.object_name limit 48) r
      join public.owners o on o.id = r.owner_id;
    return jsonb_build_object('items', items, 'next', null);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', q.object_name, 'postId', q.post_id, 'at', q.created_at,
      'body', (select p.body from public.community_posts p where p.id = q.post_id),
      'author', companion_private.admin_actor_json(q.actor_id)) order by q.created_at desc, q.object_name desc), '[]') into items
    from (select * from companion_private.pictures_waiting w where p_at is null or (w.created_at, w.object_name) < (p_at, p_name)
      order by w.created_at desc, w.object_name desc limit 25) q;
  n := jsonb_array_length(items);
  if n > 24 then items := items - 24; end if;
  return jsonb_build_object('items', items, 'next', case when n > 24 then jsonb_build_object('at', items->23->>'at', 'name', items->23->>'name') end);
end $$;

-- As report_image_open (0091), for a picture others can see or one that was taken down.
create function companion_admin.picture_open(p_name text, p_viewer uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if p_viewer is null or not exists(select 1 from auth.users u where u.id = p_viewer)
      or exists(select 1 from public.owners o where o.auth_user_id = p_viewer) then
    raise exception using errcode='22023', message='the image reviewer must be a sign-in that is no account in the app';
  end if;
  if not exists(select 1 from companion_private.public_pictures x where x.object_name = p_name)
      and not exists(select 1 from companion_private.picture_reviews r where r.object_name = p_name and r.outcome = 'REMOVED') then
    raise exception using errcode='P0001', message='image not found';
  end if;
  delete from companion_private.media_review_grants where expires_at < now() - interval '90 days';
  insert into companion_private.media_review_grants(object_name, viewer, expires_at) values (p_name, p_viewer, now() + interval '10 minutes');
  return jsonb_build_object('path', p_name);
end $$;

-- "没问题" (p_fine), or taken down: a post's picture is hidden from everyone but its author, an avatar
-- is taken off whoever wears it.
create function companion_admin.picture_review(p_name text, p_fine boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare x companion_private.public_pictures%rowtype;
begin
  perform companion_private.admin_reason(p_reason);
  if p_fine is null then raise exception using errcode='22023', message='fine must be true or false'; end if;
  -- One operator at a time per picture: "fine" said while it is being taken down must not undo the record of that.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || p_name, 0));
  select * into x from companion_private.public_pictures where object_name = p_name;
  if not found then raise exception using errcode='P0001', message='image not found'; end if;
  if not p_fine then
    update companion_private.post_media set review_status = 'REMOVED' where object_name = p_name;
    if x.post_id is null then
      update public.owners set avatar_url = null where avatar_url = 'upload:' || substr(p_name, 8);
      -- Not of a deleted one: what it had stays until somebody empties it (0144).
      update public.companions set avatar = null, updated_at = now() where avatar = 'upload:' || substr(p_name, 8) and status <> 'DELETED';
    end if;
  end if;
  insert into companion_private.picture_reviews(object_name, owner_id, post_id, companion_id, outcome)
    values (p_name, x.owner_id, x.post_id, x.companion_id, case when p_fine then 'FINE' else 'REMOVED' end)
    on conflict (object_name) do update set owner_id = excluded.owner_id, post_id = excluded.post_id, companion_id = excluded.companion_id,
      outcome = excluded.outcome, reviewed_by = excluded.reviewed_by, reviewed_at = now();
  perform companion_private.admin_note(case when p_fine then 'PASS_IMAGE' else 'REMOVE_IMAGE' end, 'IMAGE', p_name, x.owner_id, p_reason,
    jsonb_strip_nulls(jsonb_build_object('post', x.post_id, 'companion', x.companion_id)));
  return jsonb_build_object('outcome', case when p_fine then 'FINE' else 'REMOVED' end);
end $$;

-- Puts back a picture that was taken down here. An avatar goes back on only where none was chosen
-- since, and not when its owner deleted the file.
create function companion_admin.picture_restore(p_name text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.picture_reviews%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('picture:' || p_name, 0));
  select * into r from companion_private.picture_reviews where object_name = p_name and outcome = 'REMOVED' for update;
  if not found or (r.post_id is null and not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = p_name)) then
    raise exception using errcode='P0001', message='image not found';
  end if;
  update companion_private.picture_reviews set outcome = 'FINE', reviewed_by = session_user, reviewed_at = now() where object_name = p_name;
  if r.post_id is not null then
    update companion_private.post_media set review_status = 'VISIBLE' where object_name = p_name;
  elsif r.companion_id is not null then
    update public.companions set avatar = 'upload:' || substr(p_name, 8), updated_at = now() where id = r.companion_id and avatar is null;
  else
    update public.owners set avatar_url = 'upload:' || substr(p_name, 8) where id = r.owner_id and avatar_url is null;
  end if;
  perform companion_private.admin_note('RESTORE_IMAGE', 'IMAGE', p_name, r.owner_id, p_reason,
    jsonb_strip_nulls(jsonb_build_object('post', r.post_id, 'companion', r.companion_id)));
  return jsonb_build_object('outcome', 'FINE');
end $$;

-- The page 内容安全: how often each rule was hit in the last 30 days (Asia/Shanghai), by day, rule,
-- place and what was done; and the 50 newest posts and comments others can see that were counted and still stand.
create function companion_admin.content_safety()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'days', (select coalesce(jsonb_agg(to_jsonb(q) order by q.day desc, q.category, q.surface, q.outcome), '[]') from (
      select (h.created_at at time zone 'Asia/Shanghai')::date as day, h.category, h.surface, h.outcome, count(*) as hits
      from companion_private.content_hits h
      where h.created_at >= (((now() at time zone 'Asia/Shanghai')::date - 29)::timestamp at time zone 'Asia/Shanghai')
      group by 1, 2, 3, 4) q),
    'items', (select coalesce(jsonb_agg(q.item order by q.at desc), '[]') from (select * from (
      -- A draft that was published was noted twice, as it was written and as it went out: one line here.
      select distinct on (x.id) h.created_at as at, jsonb_build_object('kind', x.kind, 'id', x.id, 'body', x.body, 'source', x.source, 'createdAt', x.created_at,
          'category', h.category, 'author', companion_private.admin_actor_json(x.actor_id)) as item
      from companion_private.content_hits h
      -- An automatic post is noted by its run: the post is the one published under the run's key (0057).
      cross join lateral (select coalesce((select (p.response->>'id')::uuid from companion_private.agent_runs a
          join companion_private.community_requests p on p.actor_id = a.actor_id
            and p.key_hash = encode(sha256(convert_to(a.id::text || ':AUTO_POST', 'UTF8')), 'hex')
          where a.id = h.item_id), h.item_id) as id) i
      cross join lateral (
        select 'POST' as kind, p.id, p.body, p.source, p.created_at, p.actor_id from public.community_posts p
          where p.id = i.id and p.deleted_at is null and p.visibility <> 'PRIVATE'
        union all
        select 'COMMENT', c.id, c.body, c.source, c.created_at, c.actor_id from public.community_comments c
          join public.community_posts p on p.id = c.post_id and p.deleted_at is null and p.visibility <> 'PRIVATE'
          where c.id = i.id and c.deleted_at is null) x
      where h.outcome = 'COUNTED' and h.surface in ('POST', 'COMMENT', 'COMPANION_POST') and h.created_at > now() - interval '180 days'
        and companion_private.community_profile_available(x.actor_id, null)
      order by x.id, h.created_at desc) once order by once.at desc limit 50) q))
$$;

revoke all on function public.content_sexual_block(), public.content_note(text, text, text, uuid), public.chat_crisis_refused(uuid, text, text, text),
  companion_admin.pictures_pending(), companion_admin.picture_page(boolean, timestamptz, text), companion_admin.picture_open(text, uuid),
  companion_admin.picture_review(text, boolean, text), companion_admin.picture_restore(text, text), companion_admin.content_safety()
  from public, anon, authenticated;
grant execute on function public.content_sexual_block(), public.content_note(text, text, text, uuid),
  public.chat_crisis_refused(uuid, text, text, text) to companion_api;
grant execute on function companion_admin.pictures_pending(), companion_admin.picture_page(boolean, timestamptz, text),
  companion_admin.picture_open(text, uuid), companion_admin.picture_review(text, boolean, text), companion_admin.picture_restore(text, text),
  companion_admin.content_safety() to companion_admin, companion_support;

insert into companion_private.schema_migrations(name) values ('202612230136_content_rules');
commit;
