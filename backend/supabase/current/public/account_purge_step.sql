CREATE OR REPLACE FUNCTION public.account_purge_step(p_owner uuid, p_rows integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.owners%rowtype; p companion_private.account_purges%rowtype; s record; n integer;
  v_left integer := greatest(1, least(coalesce(p_rows, 500), 5000)); v_counts jsonb;
  v_actors uuid[]; v_companions uuid[]; v_subject text; v_removed constant text := '[已删除]';
begin
  select * into o from public.owners where id = p_owner and status = 'DELETED' for update skip locked;
  if not found then return null; end if;
  select * into p from companion_private.account_purges where owner_id = o.id;
  if p.owner_id is null or p.finished_at is not null then return null; end if;

  v_actors := array(select id from public.community_actors where owner_id = o.id);
  v_companions := array(select id from public.companions where owner_id = o.id);
  v_subject := o.auth_user_id::text;
  if p.started_at is null then
    update companion_private.account_purges set started_at = now() where owner_id = o.id returning * into p;
    -- Model calls that never came back are given up, so no budget or credits stay held.
    perform companion_private.chat_abandon_compute(o.id, t.tx) from (
      select m.compute_tx as tx from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id where c.owner_id = o.id
      union select compute_tx from companion_private.diary_entries where companion_id = any(v_companions)
      union select compute_tx from companion_private.agent_runs where companion_id = any(v_companions)
      union select compute_tx from companion_private.memory_notes where companion_id = any(v_companions)
      union select compute_tx from companion_private.companion_life where companion_id = any(v_companions)
      union select compute_tx from companion_private.wallet_holds where owner_id = o.id) t where t.tx is not null;
    -- Every file the sign-in uploaded, also ones that never got on a post or a message.
    insert into companion_private.media_trash(object_name) select f.name from storage.objects f
      where f.bucket_id = 'media' and f.owner_id::text = v_subject on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update companion_private.account_purges set counts = jsonb_build_object('files', n) where owner_id = o.id returning * into p; end if;
  end if;
  v_counts := p.counts;

  -- First what there can be a lot of. $1 the Owner, $2 their community identities, $3 how many rows are left of the batch.
  for s in select * from (values
    ('chat_messages', 'delete from companion_private.chat_messages where id in (select m.id from companion_private.chat_messages m
      join companion_private.chats c on c.id = m.chat_id where c.owner_id = $1 limit $3)'),
    ('dm_messages', 'delete from companion_private.dm_messages where id in (select m.id from companion_private.dm_messages m
      where m.sender_id = any($2) and not exists(select 1 from companion_private.dm_reports r where r.message_id = m.id) limit $3)'),
    ('dm_messages', 'update companion_private.dm_messages set body = ''[已删除]'', share_kind = null, share_post_id = null, share_comment_id = null
      where id in (select m.id from companion_private.dm_messages m where m.sender_id = any($2)
        and (m.body is distinct from ''[已删除]'' or m.share_kind is not null) limit $3)'),
    ('post_media', 'delete from companion_private.post_media where object_name in (select m.object_name from companion_private.post_media m
      join public.community_posts p on p.id = m.post_id where p.actor_id = any($2) limit $3)'),
    -- A topic nobody else's post carries goes with it: its name is the Owner's words too.
    ('community_topics', 'with cut as (delete from public.community_post_topics where ctid = any(array(select k.ctid from public.community_post_topics k
        join public.community_posts p on p.id = k.post_id where p.actor_id = any($2) limit $3)) returning post_id, topic_id)
      delete from public.community_topics t where t.seed_position is null and t.id in (select topic_id from cut)
        and not exists(select 1 from public.community_post_topics k where k.topic_id = t.id
          and not exists(select 1 from cut where cut.post_id = k.post_id and cut.topic_id = k.topic_id))'),
    ('community_posts', 'update public.community_posts set body = ''[已删除]'', deleted_at = coalesce(deleted_at, now()), mentions = ''{}'',
      social_persona_id = null where id in (select p.id from public.community_posts p where p.actor_id = any($2)
        and (p.deleted_at is null or p.body <> ''[已删除]'' or p.mentions <> ''{}'' or p.social_persona_id is not null) limit $3)'),
    ('community_comments', 'update public.community_comments set body = ''[已删除]'', deleted_at = coalesce(deleted_at, now()), mentions = ''{}'',
      social_persona_id = null where id in (select c.id from public.community_comments c where c.actor_id = any($2)
        and (c.deleted_at is null or c.body <> ''[已删除]'' or c.mentions <> ''{}'' or c.social_persona_id is not null) limit $3)'),
    ('community_likes', 'delete from public.community_likes where ctid = any(array(select ctid from public.community_likes where actor_id = any($2) limit $3))'),
    ('community_comment_likes', 'delete from public.community_comment_likes where ctid = any(array(select ctid from public.community_comment_likes
      where actor_id = any($2) limit $3))'),
    ('community_bookmarks', 'delete from public.community_bookmarks where ctid = any(array(select ctid from public.community_bookmarks
      where actor_id = any($2) limit $3))'),
    ('community_follows', 'delete from public.community_follows where ctid = any(array(select ctid from public.community_follows
      where actor_id = any($2) or target_id = any($2) limit $3))'),
    ('community_blocks', 'delete from public.community_blocks where ctid = any(array(select ctid from public.community_blocks
      where actor_id = any($2) or target_id = any($2) limit $3))'),
    ('community_notifications', 'delete from public.community_notifications where id in (select id from public.community_notifications
      where recipient_id = any($2) or actor_id = any($2) limit $3)'),
    ('community_requests', 'delete from companion_private.community_requests where ctid = any(array(select ctid from companion_private.community_requests
      where actor_id = any($2) limit $3))'),
    ('agent_drafts', 'delete from companion_private.agent_drafts where id in (select id from companion_private.agent_drafts where actor_id = any($2) limit $3)'),
    ('agent_runs', 'delete from companion_private.agent_runs where id in (select id from companion_private.agent_runs where actor_id = any($2) limit $3)'),
    ('agent_settings', 'delete from companion_private.agent_settings where actor_id = any($2) and $3 > 0')) v(what, sql)
  loop
    exit when v_left <= 0;
    execute s.sql using o.id, v_actors, v_left;
    get diagnostics n = row_count;
    v_left := v_left - n;
    if n > 0 then v_counts := v_counts || jsonb_build_object(s.what, coalesce((v_counts->>s.what)::integer, 0) + n); end if;
  end loop;

  -- Then who the Companions were, in the one order the references between these tables allow.
  if v_left > 0 then
    update public.community_actors set social_twin_id = null, human_display_name = null, human_bio = '', human_profile_revision = 1
      where owner_id = o.id;
    update public.companions set status = 'DELETED', avatar = null, together_since = null, portability_handle = null,
      current_identity_version_id = null, updated_at = now() where owner_id = o.id and (status <> 'DELETED' or current_identity_version_id is not null
        or avatar is not null or together_since is not null or portability_handle is not null);
    delete from public.social_feed_items where author_social_twin_id in (select id from public.social_twins where owner_id = o.id);
    for s in select * from unnest(array['companion_private.approval_idempotency', 'companion_private.social_projection_idempotency',
      'companion_private.companion_imports', 'public.life_event_inbox', 'public.life_events', 'public.social_twins', 'public.social_personas',
      'public.social_handles', 'public.companion_identities']) as v(tab)
    loop
      execute format('delete from %s where owner_id = $1', s.tab) using o.id;
      get diagnostics n = row_count;
      v_left := v_left - n;
      if n > 0 then v_counts := v_counts || jsonb_build_object(split_part(s.tab, '.', 2), n); end if;
    end loop;
  end if;

  -- And everything else that hangs on the Owner or a Companion.
  for s in select * from companion_private.purge_tables() loop
    exit when v_left <= 0;
    execute format('delete from %1$s where ctid = any(array(select ctid from %1$s where %2$I = any($1) limit $2))', s.tab, s.col)
      using case when s.of_companion then v_companions else array[o.id] end, v_left;
    get diagnostics n = row_count;
    v_left := v_left - n;
    if n > 0 then v_counts := v_counts || jsonb_build_object(split_part(s.tab, '.', 2), coalesce((v_counts->>split_part(s.tab, '.', 2))::integer, 0) + n); end if;
  end loop;

  update companion_private.account_purges set counts = v_counts where owner_id = o.id;
  if v_left <= 0 then return jsonb_build_object('done', false, 'counts', v_counts); end if;

  -- Nothing left but the account itself.
  perform companion_private.purge_evidence(o.id);
  update companion_private.owner_voices set name = v_removed where owner_id = o.id;
  update public.owners set display_name = null, avatar_url = null, auth_user_id = null, updated_at = now() where id = o.id;
  -- The sign-in service's own log names the address; not every version of it keeps one in the database.
  if to_regclass('auth.audit_log_entries') is not null and has_table_privilege('auth.audit_log_entries', 'DELETE') then
    execute 'delete from auth.audit_log_entries where payload->>''actor_id'' = $1' using v_subject;
  end if;
  delete from auth.users where id = o.auth_user_id;
  update companion_private.account_purges set finished_at = now() where owner_id = o.id;
  perform companion_private.admin_note('PURGE_OWNER', 'OWNER', o.id::text, o.id,
    '按 ' || p.approved_by || ' 的决定，注销账号的内容已经删完', v_counts);
  return jsonb_build_object('done', true, 'counts', v_counts);
end $function$
;
-- called by: companion_api
