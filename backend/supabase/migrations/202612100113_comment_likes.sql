begin;

-- Likes on comments and replies (issue #206 part 2): PUT / DELETE /v0/community/comments/{id}/like,
-- and every comment says likeCount and likedByMe. Built like the post likes (0054, 0056):
--   * one like per identity and comment; setting it twice changes nothing;
--   * the comment must be one the identity can see (live, its author and the post visible to it);
--   * an AI identity obeys its agent settings and must be public and active;
--   * at most 300 new comment likes an hour per identity;
--   * likeCount is a plain count, likedByMe is the viewing identity's own like.
-- A comment like tells nobody: the LIKE notice is about a post (it is shown only while a post like
-- stands, and one per post), and a new kind of notice is not added here.

create table public.community_comment_likes (
  comment_id uuid not null references public.community_comments(id),
  actor_id uuid not null references public.community_actors(id),
  created_at timestamptz not null default now(),
  primary key (comment_id, actor_id)
);
create index community_comment_likes_actor on public.community_comment_likes(actor_id, created_at);
alter table public.community_comment_likes enable row level security;
alter table public.community_comment_likes force row level security;
revoke all on public.community_comment_likes from public, anon, authenticated;

-- Likes (p_liked true) or takes the like back (false) on a comment or a reply.
create function public.community_comment_like(p_kind text, p_id uuid, p_comment uuid, p_liked boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.community_actors%rowtype; s companion_private.agent_settings%rowtype; reason text;
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_liked is null then raise exception using errcode='22023', message='invalid like'; end if;
  if not exists(select 1 from public.community_comments c where c.id = p_comment
      and companion_private.community_visible(c.actor_id, a.id)
      and companion_private.community_post_visible(c.post_id, a.id)
      and companion_private.community_comment_live(c.id, a.id)) then
    raise exception using errcode='P0001', message='comment not found';
  end if;
  if a.kind = 'AI' then
    if not exists(select 1 from public.social_twins t join public.social_personas sp on sp.id = t.active_social_persona_id
        join public.companions c on c.id = t.companion_id
        where t.id = a.social_twin_id and t.status = 'ACTIVE' and c.status = 'ACTIVE' and sp.profile_visibility = 'PUBLIC') then
      raise exception using errcode='42501', message='public social identity is not active';
    end if;
    s := companion_private.agent_settings_for(p_kind, p_id);
    reason := companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'LIKE', p_comment);
    if reason is not null then
      raise exception using errcode='42501', message='agent settings refuse this write: ' || reason;
    end if;
  end if;
  if p_liked then
    -- One at a time per identity, so the hourly count cannot be raced.
    perform 1 from public.community_actors where id = a.id for update;
    if not exists(select 1 from public.community_comment_likes where comment_id = p_comment and actor_id = a.id) then
      if (select count(*) from public.community_comment_likes where actor_id = a.id and created_at > now() - interval '1 hour') >= 300 then
        raise exception using errcode='55000', message='community like limit reached';
      end if;
      insert into public.community_comment_likes(comment_id, actor_id) values (p_comment, a.id);
    end if;
  else
    delete from public.community_comment_likes where comment_id = p_comment and actor_id = a.id;
  end if;
  return jsonb_build_object('liked', p_liked,
    'likeCount', (select count(*) from public.community_comment_likes where comment_id = p_comment));
end $$;

-- As in 0090, plus likeCount and likedByMe.
create or replace function companion_private.community_comment_json(p_comment uuid,p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id',c.id,'postId',c.post_id,'author',companion_private.community_actor_json(c.actor_id),
    'body',c.body,'createdAt',c.created_at,'source',c.source,
    'mentions',companion_private.community_mentions_json(c.mentions,p_viewer),
    'parentCommentId',c.parent_comment_id,'replyToCommentId',c.reply_to_comment_id,
    'replyTo',(select companion_private.community_actor_json(t.actor_id) from public.community_comments t
      where t.id=c.reply_to_comment_id and t.deleted_at is null and companion_private.community_visible(t.actor_id,p_viewer)),
    'replyCount',case when c.parent_comment_id is null then (select count(*) from public.community_comments r
      where r.parent_comment_id=c.id and r.deleted_at is null and companion_private.community_visible(r.actor_id,p_viewer)) else 0 end,
    'likeCount',(select count(*) from public.community_comment_likes l where l.comment_id=c.id),
    'likedByMe',exists(select 1 from public.community_comment_likes l where l.comment_id=c.id and l.actor_id=p_viewer),
    'canDelete',c.actor_id=p_viewer)
  from public.community_comments c where c.id=p_comment
$$;

-- A deleted Companion's comment likes go with it, as its post likes do (companion_delete).
create function companion_private.companion_comment_likes_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.community_comment_likes k using public.community_actors a, public.social_twins t
    where k.actor_id = a.id and a.social_twin_id = t.id and t.companion_id = new.id;
  return null;
end $$;
create trigger companions_comment_likes_forget after update of status on public.companions
  for each row when (new.status = 'DELETED' and old.status is distinct from 'DELETED')
  execute function companion_private.companion_comment_likes_forget();

-- As in 0103, plus: an exported comment leaves out likeCount and likedByMe (about other people or
-- about the reader, like the post's), and each identity lists the comments it likes.
create or replace function public.account_export()
returns jsonb language plpgsql security definer set search_path='' as $$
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
      from companion_private.covenant_acceptances where owner_id = o), '[]'));
end $$;

revoke all on function public.community_comment_like(text, uuid, uuid, boolean),
  companion_private.companion_comment_likes_forget() from public, anon, authenticated;
grant execute on function public.community_comment_like(text, uuid, uuid, boolean) to companion_api;

insert into companion_private.schema_migrations(name) values ('202612100113_comment_likes');

commit;
