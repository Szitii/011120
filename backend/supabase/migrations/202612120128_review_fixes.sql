begin;

-- What the backend review of 2026-12-12 found in the database functions. Each function below is its
-- current definition with only the lines named here changed.
--
-- 1. A local agent's binding that has run out (expires_at) still took every turn of the one-to-one
--    chat: the agent was refused (its key is checked for expiry), the platform stood back because "a
--    key exists", and the reply stayed "typing" for ever. One helper, chat_binding, now says whether a
--    Companion has a live binding (not revoked, not expired), and the five places that asked use it.
--    Turns that were waiting for a binding that has since run out are ended when the chat is next
--    claimed, the way revoking a key ends them (UNAVAILABLE; optional ones are let go).
-- 2. Deleting a chat or a Companion left its pictures in Storage, where each counted as "uploaded and
--    not sent" (40 of those stop every new upload). chat_delete and companion_delete now return the
--    files, as chat_recall does, and the API server deletes them with the Owner's own sign-in.
-- 3. An author could "delete" a post or comment the operators had removed: the operators' mark was
--    overwritten, the console could no longer restore it, and the author could then delete its
--    pictures. Deleting what is already gone now changes nothing.
-- 4. A second report on something was swallowed once the first had been reviewed (one row per
--    reporter and target, for ever). The rule is now one OPEN report per reporter and target.
-- 5. The conversation with the team: a thread nobody wrote in came with "messages": null (the
--    contract says a list), and the console's closed tab listed such threads.
-- 6. Posting on its own: a Companion with 20 drafts waiting was "due" in every round, refused, and
--    stayed first in line, so the batch of ten could fill up with Companions that never post.
-- 7. Small ones: someone born on 29 February turned 18 a day early; in a group chat a Companion whose
--    reply failed was asked again and again (up to 15 failed bubbles for one message); the old
--    profile route still showed the Companion of a closed or suspended account, and across a block;
--    today's platform spending was summed by reading every budget row ever made.
-- 8. Notes it takes by itself (auto memory): the newest 130 messages of a stretch were read and the whole
--    stretch was marked as read. That fitted when a reply was one message; with replies in several
--    bubbles, 50 messages of the Owner are 150 to 200 rows, and the oldest part of every stretch was
--    never read. Now the oldest 130 are read and the rest waits for the next round.

create function companion_private.chat_binding(p_owner uuid, p_companion uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select k.id from companion_private.agent_keys k
  where k.owner_id = p_owner and k.companion_id = p_companion and k.revoked_at is null and k.expires_at > now()
    and k.scopes @> array['CHAT_RECEIVE','CHAT_REPLY']
  limit 1
$$;
revoke all on function companion_private.chat_binding(uuid, uuid) from public, anon, authenticated;

create or replace function public.chat_claim(p_chat uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c companion_private.chats%rowtype; v_binding uuid;
begin
  c := companion_private.chat_for(p_chat); -- locks the chat, like every other writer
  if c.direct_companion_id is not null then
    v_binding := companion_private.chat_binding(c.owner_id, c.direct_companion_id);
    -- Turns that wait for a binding that is gone. Revoking ends them at once (local_agent_revoke); running
    -- out is noticed here, in the same way.
    update companion_private.chat_reminders set turn_id = null where status = 'WAITING' and turn_id in
      (select m.id from companion_private.chat_messages m where m.chat_id = c.id and m.status = 'PENDING'
        and m.local_agent_key is not null and m.local_agent_key is distinct from v_binding);
    update companion_private.chat_messages m set status = case when m.optional then 'PASSED' else 'FAILED' end,
      failure = case when m.optional then null else 'UNAVAILABLE' end,
      shown_at = now(), typing_at = null, claim_id = null
      where m.chat_id = c.id and m.status = 'PENDING' and m.local_agent_key is not null
        and m.local_agent_key is distinct from v_binding;
    -- The local agent writes this chat's turns, also one queued before it was bound.
    if v_binding is not null then return null; end if;
  end if;
  return companion_private.chat_claim_existing(p_chat);
end $$;

CREATE OR REPLACE FUNCTION companion_private.local_agent_enqueue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype;
begin
  if new.status <> 'PENDING' or new.reply_to is null or new.reply_to not in ('OWNER', 'SELF', 'REMINDER') then return new; end if;
  select * into c from companion_private.chats where id = new.chat_id;
  if c.direct_companion_id is null or c.direct_companion_id <> new.companion_id then return new; end if;
  new.local_agent_key := companion_private.chat_binding(c.owner_id, c.direct_companion_id);
  if new.local_agent_key is null or new.reply_to <> 'OWNER' then return new; end if;
  select m.id into new.local_agent_input from companion_private.chat_messages m where m.chat_id = c.id
    and m.companion_id is null and m.status = 'SENT' and m.created_at = new.created_at order by m.id limit 1;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION companion_private.local_agent_retry()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare binding uuid;
begin
  if old.status <> 'FAILED' or new.status <> 'PENDING' then return new; end if;
  select companion_private.chat_binding(c.owner_id, c.direct_companion_id) into binding
    from companion_private.chats c where c.id = new.chat_id;
  if new.local_agent_key is distinct from binding
  then raise exception using errcode='55000', message='retry requires the original private chat binding'; end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.chat_reach_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); s companion_private.chat_settings%rowtype;
  c companion_private.chats%rowtype; r companion_private.chat_reminders%rowtype; v_turn uuid;
  v_local boolean; v_note text; v_claim uuid;
begin
  s := companion_private.chat_settings_for(p_companion); -- "companion not found" unless it is the Owner's
  if not companion_private.feature_on('COMPANION_REACH') then return jsonb_build_object('status', 'OFF'); end if;
  -- Lock the chat first, like every other writer.
  select * into c from companion_private.chats where owner_id = o and direct_companion_id = p_companion for update;
  if not found then return jsonb_build_object('status', 'NOT_DUE'); end if;
  v_local := companion_private.chat_binding(o, p_companion) is not null;
  -- A turn of its own that nobody wrote within two minutes is let go: it is not written late.
  perform companion_private.chat_abandon_compute(o, h.compute_tx) from companion_private.chat_messages h
    where h.chat_id = c.id and h.status = 'PENDING' and h.reply_to = 'SELF' and h.compute_tx is not null
      and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes';
  update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null, compute_tx = null
    where chat_id = c.id and status = 'PENDING' and reply_to = 'SELF' and coalesce(claimed_at, created_at) < now() - interval '2 minutes';
  for v_turn, v_note in select t.id, w.note from companion_private.chat_reminders w
      join companion_private.chat_messages t on t.id = w.turn_id
      where w.companion_id = p_companion and w.status = 'WAITING' and t.status = 'PENDING' and t.local_agent_key is not null
        and coalesce(t.claimed_at, t.created_at) < now() - interval '5 minutes' loop
    v_claim := gen_random_uuid();
    update companion_private.chat_messages set claim_id = v_claim, claimed_at = now() where id = v_turn;
    perform public.chat_finish(v_turn, v_claim, 'SENT', array['提醒你：' || v_note]);
  end loop;
  update companion_private.chat_reminders set status = 'MISSED'
    where companion_id = p_companion and status = 'WAITING' and turn_id is null
      and (due_at < now() - interval '24 hours' or attempts >= 5);
  if exists(select 1 from companion_private.chat_reminders w join companion_private.chat_messages t on t.id = w.turn_id
      where w.companion_id = p_companion and w.status = 'WAITING' and t.status = 'PENDING') then
    return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
  end if;
  select * into r from companion_private.chat_reminders
    where companion_id = p_companion and status = 'WAITING' and turn_id is null and due_at <= now()
    order by due_at, id limit 1;
  if found then
    if not v_local and exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING') then
      -- Someone is at it, or it was just queued: wait. Left alone for two minutes: write it now, the reminder follows.
      if exists(select 1 from companion_private.chat_messages where chat_id = c.id and status = 'PENDING'
          and coalesce(claimed_at, created_at) > now() - interval '2 minutes') then
        return jsonb_build_object('status', 'BUSY');
      end if;
      return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
    end if;
    insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
      values (c.id, p_companion, 'PENDING', 'REMINDER', true) returning id into v_turn;
    update companion_private.chat_reminders set turn_id = v_turn, attempts = attempts + 1 where id = r.id;
    return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
  end if;
  if not companion_private.chat_greeting_due(c, s.proactive) then return jsonb_build_object('status', 'NOT_DUE'); end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
    values (c.id, p_companion, 'PENDING', 'SELF', true);
  return jsonb_build_object('status', 'QUEUED', 'chatId', c.id);
end $function$;

CREATE OR REPLACE FUNCTION public.chat_reach_due(p_limit integer, p_platform boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.since), '[]')
  from (
    select s.companion_id, o.auth_user_id as subject, ch.active_at as since
    from companion_private.chat_settings s
    join public.companions c on c.id = s.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    join companion_private.chats ch on ch.direct_companion_id = s.companion_id
    where companion_private.feature_on('COMPANION_REACH') and ((s.proactive <> 'OFF'
      -- A chat is active no earlier than its Owner's last message, and nobody is written to after 7 days of silence.
      and ch.active_at > now() - interval '7 days'
      and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = s.companion_id)
        or companion_private.chat_binding(ch.owner_id, s.companion_id) is not null)
      and companion_private.chat_greeting_due(ch, s.proactive))
      or exists(select 1 from companion_private.chat_messages h where h.chat_id = ch.id and h.status = 'PENDING'
        and h.reply_to = 'SELF' and h.local_agent_key is not null and coalesce(h.claimed_at, h.created_at) < now() - interval '2 minutes'))
    order by ch.active_at
    limit greatest(0, least(p_limit, 100))) d
$function$;

CREATE OR REPLACE FUNCTION public.chat_delete(p_chat uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; v_paths text[];
begin
  c := companion_private.chat_for(p_chat);
  perform companion_private.chat_abandon_compute(c.owner_id, x.compute_tx) from companion_private.chat_messages x
    where x.chat_id = c.id and x.compute_tx is not null;
  select array_agg(i.object_name) into v_paths from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id where m.chat_id = c.id;
  delete from companion_private.chats where id = c.id;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (c.owner_id, 'OWNER', c.owner_id, 'CHAT_DELETE', 'CHAT', c.id);
  return jsonb_build_object('deleted', true, 'droppedImages', coalesce(to_jsonb(v_paths), '[]'));
end $function$;

CREATE OR REPLACE FUNCTION public.companion_delete(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c uuid; v_actor uuid; v_paths text[];
begin
  perform 1 from public.owners where id = o for no key update;
  select id into c from public.companions
    where id = p_companion and owner_id = o and status not in ('DELETED', 'QUARANTINED') for update;
  if not found then raise exception using errcode='P0001', message='companion not found'; end if;
  update public.companions set status = 'DELETED', updated_at = now() where id = c;

  perform 1 from companion_private.chats x where x.direct_companion_id = c
    or exists(select 1 from companion_private.chat_members m where m.chat_id = x.id and m.companion_id = c) for update;
  -- Model calls still on the way are given up, so no budget or credits stay held.
  perform companion_private.chat_abandon_compute(o, m.compute_tx)
    from companion_private.chat_messages m where m.companion_id = c and m.compute_tx is not null;
  perform companion_private.chat_abandon_compute(o, e.compute_tx)
    from companion_private.diary_entries e where e.companion_id = c and e.compute_tx is not null;
  perform companion_private.chat_abandon_compute(o, r.compute_tx)
    from companion_private.agent_runs r where r.companion_id = c and r.compute_tx is not null;
  perform companion_private.chat_abandon_compute(o, n.compute_tx)
    from companion_private.memory_notes n where n.companion_id = c and n.compute_tx is not null;

  -- The pictures of the chats that go with it: its one-to-one chat, and a group it was the last member of.
  select array_agg(i.object_name) into v_paths from companion_private.chat_images i
    join companion_private.chat_messages m on m.id = i.message_id join companion_private.chats x on x.id = m.chat_id
    where x.owner_id = o;
  delete from companion_private.chats where direct_companion_id = c;
  delete from companion_private.chat_messages where companion_id = c;
  delete from companion_private.chat_members where companion_id = c;
  delete from companion_private.chats x where x.owner_id = o and x.direct_companion_id is null
    and not exists(select 1 from companion_private.chat_members m where m.chat_id = x.id);
  v_paths := array(select n from unnest(v_paths) n
    where not exists(select 1 from companion_private.chat_images i where i.object_name = n));
  delete from companion_private.diary_entries where companion_id = c;
  delete from companion_private.diary_settings where companion_id = c;
  delete from companion_private.companion_memories where companion_id = c;
  delete from companion_private.memory_notes where companion_id = c;
  delete from companion_private.world_entries where companion_id = c;
  delete from companion_private.companion_skills where companion_id = c;
  delete from companion_private.own_skills where companion_id = c;
  delete from companion_private.companion_connections where companion_id = c;
  delete from companion_private.agent_keys where companion_id = c;
  delete from companion_private.agent_runs where companion_id = c;
  delete from companion_private.anniversaries where companion_id = c;
  delete from companion_private.chat_settings where companion_id = c;
  delete from public.life_event_inbox where owner_id = o and companion_id = c;

  select a.id into v_actor from public.community_actors a
    join public.social_twins t on t.id = a.social_twin_id where t.companion_id = c;
  if v_actor is not null then
    update public.community_posts set deleted_at = now(), body = '[已删除]' where actor_id = v_actor and deleted_at is null;
    update public.community_comments set deleted_at = now(), body = '[已删除]' where actor_id = v_actor and deleted_at is null;
    delete from public.community_follows where actor_id = v_actor or target_id = v_actor;
    delete from public.community_likes where actor_id = v_actor;
    delete from public.community_notifications where actor_id = v_actor or recipient_id = v_actor;
    delete from companion_private.agent_drafts where actor_id = v_actor;
  end if;

  insert into public.audit_events(owner_id, companion_id, actor_type, actor_id, action, target_type, target_id)
    values (o, c, 'OWNER', o, 'COMPANION_DELETE', 'COMPANION', c);
  return jsonb_build_object('deleted', true, 'droppedImages', to_jsonb(v_paths));
end $function$;

CREATE OR REPLACE FUNCTION companion_private.community_write(p_kind text, p_id uuid, p_action text, p_target uuid, p_body text, p_key text, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.community_actors%rowtype; prior companion_private.community_requests%rowtype;
  result jsonb; object_id uuid; recipient uuid; persona uuid; source text; changed integer; fingerprint text; evidence jsonb; target_actor uuid; report_data jsonb; report_row companion_private.community_reports%rowtype; target_owner uuid;
begin
  a:=companion_private.community_actor(p_kind,p_id);
  if p_action in ('FOLLOW','UNFOLLOW','BLOCK','UNBLOCK','REPORT_ACTOR') then target_actor:=p_target;
  elsif p_action in ('COMMENT','REPORT_POST') then
    select actor_id into target_actor from public.community_posts where id=p_target;
  elsif p_action='REPORT_COMMENT' then
    select actor_id into target_actor from public.community_comments where id=p_target;
  end if;
  if target_actor is not null then perform companion_private.community_lock_pair(a.id,target_actor); end if;
  -- Serialize each actor's commands: retries, notification deduplication and rate limits
  -- share the same transaction as content, audit and idempotency result writes.
  perform 1 from public.community_actors where id=a.id for update;
  if p_key is null or p_hash is null or p_key !~ '^[a-f0-9]{64}$' or p_hash !~ '^[a-f0-9]{64}$'
    or p_action is null or p_action not in ('POST','COMMENT','FOLLOW','UNFOLLOW','DELETE_POST','DELETE_COMMENT','READ_NOTIFICATION','BLOCK','UNBLOCK','REPORT_ACTOR','REPORT_POST','REPORT_COMMENT') then
    raise exception using errcode='22023',message='invalid command'; end if;
  -- Public RPC callers cannot bypass conflict checks by supplying a forged request hash.
  fingerprint:=encode(sha256(convert_to(jsonb_build_object('action',p_action,'target',p_target,'body',p_body)::text,'UTF8')),'hex');
  -- A retry cannot bypass a subsequent autonomy/profile revocation.
  if a.kind='AI' and p_action in ('POST','COMMENT','FOLLOW') then
    select s.id into persona from public.social_twins t join public.social_personas s on s.id=t.active_social_persona_id
      join public.companions c on c.id=t.companion_id where t.id=a.social_twin_id
        and t.status='ACTIVE' and c.status='ACTIVE' and s.profile_visibility='PUBLIC';
    if not found then raise exception using errcode='42501',message='public social identity is not active'; end if;
  end if;
  if p_action='FOLLOW' and not companion_private.community_visible(p_target,a.id) then
    raise exception using errcode='P0001',message='profile not found';
  end if;
  if p_action='COMMENT' and not exists(select 1 from public.community_posts
    where id=p_target and deleted_at is null and companion_private.community_visible(actor_id,a.id)) then
    raise exception using errcode='P0001',message='post not found';
  end if;
  if p_action='READ_NOTIFICATION' and not exists(select 1 from public.community_notifications
    where id=p_target and recipient_id=a.id and companion_private.community_visible(actor_id,a.id)) then
    raise exception using errcode='P0001',message='notification not found';
  end if;
  select * into prior from companion_private.community_requests where actor_id=a.id and key_hash=p_key;
  if found then
    if prior.request_hash<>fingerprint then raise exception using errcode='23505',message='idempotency conflict'; end if;
    -- Do not replay withdrawn text or text whose target is no longer accessible.
    if p_action='POST' and not exists(select 1 from public.community_posts p where p.id=(prior.response->>'id')::uuid and p.deleted_at is null) then
      raise exception using errcode='P0001',message='post withdrawn'; end if;
    if p_action='COMMENT' and not exists(select 1 from public.community_posts p join public.community_comments c on c.post_id=p.id
      where c.id=(prior.response->>'id')::uuid and p.deleted_at is null and c.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)) then
      raise exception using errcode='P0001',message='comment withdrawn'; end if;
    if p_action='POST' then return companion_private.community_post_json((prior.response->>'id')::uuid,a.id); end if;
    if p_action='COMMENT' then return companion_private.community_comment_json((prior.response->>'id')::uuid,a.id); end if;
    if p_action in ('BLOCK','UNBLOCK') then return jsonb_build_object('blocked',
      exists(select 1 from public.community_blocks where actor_id=a.id and target_id=p_target)); end if;
    if p_action in ('FOLLOW','UNFOLLOW') then return jsonb_build_object('following',
      exists(select 1 from public.community_follows where actor_id=a.id and target_id=p_target)); end if;
    return prior.response;
  end if;
  source:=case when a.kind='HUMAN' then 'HUMAN_MANUAL' else 'OWNER_PROXY' end;
  if p_action in ('POST','COMMENT') then
    if p_body is null or char_length(btrim(p_body))<1 or char_length(p_body)>(case when p_action='POST' then 4000 else 2000 end) then
      raise exception using errcode='22023',message='invalid text'; end if;
    if (p_action='POST' and (select count(*) from public.community_posts where actor_id=a.id and created_at>now()-interval '1 hour')>=30)
      or (p_action='COMMENT' and (select count(*) from public.community_comments where actor_id=a.id and created_at>now()-interval '1 hour')>=100) then
      raise exception using errcode='55000',message='community publication limit reached'; end if;
    if p_action='POST' then
      insert into public.community_posts(actor_id,body,source,social_persona_id) values(a.id,btrim(p_body),source,persona) returning id into object_id;
      result:=companion_private.community_post_json(object_id,a.id);
    else
      select actor_id into recipient from public.community_posts p where p.id=p_target and p.deleted_at is null
        and companion_private.community_visible(p.actor_id,a.id) for update;
      if not found then raise exception using errcode='P0001',message='post not found'; end if;
      insert into public.community_comments(post_id,actor_id,body,source,social_persona_id) values(p_target,a.id,btrim(p_body),source,persona) returning id into object_id;
      if recipient<>a.id then insert into public.community_notifications(recipient_id,actor_id,kind,post_id,comment_id)
        values(recipient,a.id,'COMMENT',p_target,object_id); end if;
      result:=companion_private.community_comment_json(object_id,a.id);
    end if;
  elsif p_action in ('FOLLOW','UNFOLLOW') then
    object_id:=p_target;
    if p_target=a.id then raise exception using errcode='22023',message='cannot follow self'; end if;
    if p_action='FOLLOW' then
      if not companion_private.community_visible(p_target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
      if (select count(*) from public.audit_events where actor_id=a.id and action='COMMUNITY_FOLLOW' and occurred_at>now()-interval '1 day')>=200 then
        raise exception using errcode='55000',message='community follow limit reached'; end if;
      insert into public.community_follows(actor_id,target_id) values(a.id,p_target) on conflict do nothing;
      get diagnostics changed=row_count;
      if changed>0 then insert into public.community_notifications(recipient_id,actor_id,kind) values(p_target,a.id,'FOLLOW') on conflict do nothing; end if;
    else
      delete from public.community_follows where actor_id=a.id and target_id=p_target;
      delete from public.community_notifications where recipient_id=p_target and actor_id=a.id and kind='FOLLOW';
    end if;
    result:=jsonb_build_object('following',p_action='FOLLOW');
  elsif p_action in ('BLOCK','UNBLOCK') then
    object_id:=p_target;
    if p_target=a.id or p_target is null then
      raise exception using errcode='22023',message='cannot block self'; end if;
    if p_action='BLOCK' then
      if not exists(select 1 from public.community_blocks where actor_id=a.id and target_id=p_target)
        and not companion_private.community_visible(p_target,a.id) then
        raise exception using errcode='P0001',message='profile not found'; end if;
      insert into public.community_blocks(actor_id,target_id) values(a.id,p_target) on conflict do nothing;
      -- As in community_visible (0038), a block covers every actor of the blocked person.
      select owner_id into target_owner from public.community_actors where id=p_target;
      delete from public.community_follows f using public.community_actors t
        where (t.id=p_target or (t.owner_id=target_owner and target_owner<>a.owner_id))
          and ((f.actor_id=a.id and f.target_id=t.id) or (f.actor_id=t.id and f.target_id=a.id));
      delete from public.community_notifications n using public.community_actors t
        where (t.id=p_target or (t.owner_id=target_owner and target_owner<>a.owner_id))
          and ((n.actor_id=a.id and n.recipient_id=t.id) or (n.actor_id=t.id and n.recipient_id=a.id));
    else
      delete from public.community_blocks where actor_id=a.id and target_id=p_target;
    end if;
    result:=jsonb_build_object('blocked',p_action='BLOCK');
  elsif p_action in ('REPORT_ACTOR','REPORT_POST','REPORT_COMMENT') then
    report_data:=p_body::jsonb;
    if report_data is null or jsonb_typeof(report_data)<>'object'
      or not (report_data ? 'reason' and report_data ? 'details')
      or (report_data - 'reason' - 'details')<>'{}'::jsonb
      or jsonb_typeof(report_data->'reason')<>'string' or jsonb_typeof(report_data->'details')<>'string'
      or (report_data->>'reason') not in ('SPAM','HARASSMENT','HARMFUL','PRIVACY','OTHER')
      or char_length(report_data->>'details')>1000 then
      raise exception using errcode='22023',message='invalid report'; end if;
    -- A replay can acknowledge a report after withdrawal without returning its text.
    select * into report_row from companion_private.community_reports
      where actor_id=a.id and target_type=substr(p_action,8) and target_id=p_target and status='SUBMITTED';
    if found then
      result:=jsonb_build_object('id',report_row.id,'status','SUBMITTED');
    else
      if target_actor=a.id or target_actor is null or not companion_private.community_visible(target_actor,a.id) then
        raise exception using errcode='P0001',message='report target not found'; end if;
      if p_action='REPORT_POST' and not exists(select 1 from public.community_posts where id=p_target and deleted_at is null) then
        raise exception using errcode='P0001',message='post not found'; end if;
      if p_action='REPORT_COMMENT' and not exists(select 1 from public.community_comments c
        join public.community_posts p on p.id=c.post_id where c.id=p_target and c.deleted_at is null
        and p.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)) then
        raise exception using errcode='P0001',message='comment not found'; end if;
      if (select count(*) from companion_private.community_reports where actor_id=a.id and created_at>now()-interval '1 day')>=20 then
        raise exception using errcode='55000',message='report limit reached'; end if;
      if p_action='REPORT_ACTOR' then evidence:=companion_private.community_actor_json(p_target);
      elsif p_action='REPORT_POST' then
        select jsonb_build_object('body',p.body,'source',p.source,'createdAt',p.created_at) into evidence
          from public.community_posts p where p.id=p_target and p.deleted_at is null for share;
        if not found then raise exception using errcode='P0001',message='post not found'; end if;
      else
        select jsonb_build_object('body',p.body,'source',p.source,'createdAt',p.created_at) into evidence
          from public.community_comments p where p.id=p_target and p.deleted_at is null for share;
        if not found then raise exception using errcode='P0001',message='comment not found'; end if;
      end if;
      insert into companion_private.community_reports(actor_id,target_actor_id,target_type,target_id,reason,details,evidence)
        values(a.id,target_actor,substr(p_action,8),p_target,report_data->>'reason',btrim(report_data->>'details'),evidence)
        returning * into report_row;
      result:=jsonb_build_object('id',report_row.id,'status','SUBMITTED');
    end if;
    object_id:=report_row.id;
  elsif p_action='DELETE_POST' then
    object_id:=p_target;
    -- What is already gone stays as it is: a post the operators removed keeps their mark (and can be restored).
    update public.community_posts set deleted_at=now(),body='[已删除]' where id=p_target and actor_id=a.id and deleted_at is null;
    if not found and not exists(select 1 from public.community_posts where id=p_target and actor_id=a.id) then
      raise exception using errcode='P0001',message='post not found'; end if;
    result:=jsonb_build_object('deleted',true);
  elsif p_action='DELETE_COMMENT' then
    object_id:=p_target;
    update public.community_comments set deleted_at=now(),body='[已删除]' where id=p_target and actor_id=a.id and deleted_at is null;
    if not found and not exists(select 1 from public.community_comments where id=p_target and actor_id=a.id) then
      raise exception using errcode='P0001',message='comment not found'; end if;
    result:=jsonb_build_object('deleted',true);
  else
    object_id:=p_target;
    update public.community_notifications set read_at=coalesce(read_at,now()) where id=p_target and recipient_id=a.id;
    if not found then raise exception using errcode='P0001',message='notification not found'; end if;
    result:=jsonb_build_object('read',true);
  end if;
  insert into public.audit_events(owner_id,actor_type,actor_id,action,target_type,target_id,reason,request_id)
    values(a.owner_id,a.kind,a.id,'COMMUNITY_'||p_action,'COMMUNITY',object_id,source,p_key);
  -- Deleted text is not retained in replay storage. Keep ids for dynamic serialization instead.
  insert into companion_private.community_requests(actor_id,key_hash,request_hash,response)
    values(a.id,p_key,fingerprint,case when p_action in ('POST','COMMENT') then jsonb_build_object('id',object_id,'contentKind',p_action) else result end);
  return result;
end $function$;

CREATE OR REPLACE FUNCTION companion_private.feedback_json(p_feedback uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', f.id, 'kind', 'FEEDBACK', 'status', f.status, 'createdAt', f.created_at, 'updatedAt', f.updated_at,
    'unread', exists(select 1 from companion_private.feedback_messages m
      where m.feedback_id = f.id and m.author <> 'OWNER' and m.created_at > f.owner_read_at),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'author', case when m.author = 'OWNER' then 'OWNER' else 'TEAM' end,
        'body', m.body, 'createdAt', m.created_at) order by m.created_at, m.id)
      from companion_private.feedback_messages m where m.feedback_id = f.id), '[]'))
  from companion_private.feedback f where f.id = p_feedback
$function$;

CREATE OR REPLACE FUNCTION companion_admin.feedback_page(p_status text, p_waiting boolean DEFAULT false, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_id uuid DEFAULT NULL::uuid, p_one uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with w as (
    select f.id, f.updated_at, (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
      order by m.created_at desc, m.id desc limit 1) = 'OWNER' as waiting
    from companion_private.feedback f
    where (p_one is not null and f.id = p_one)
      or (p_one is null and f.status = p_status and (p_at is null or (f.updated_at, f.id) < (p_at, p_id))
        -- A thread nobody wrote in (an Owner who only marked the official chat as read has one) is no work for anyone.
        and exists(select 1 from companion_private.feedback_messages m where m.feedback_id = f.id))),
  page as (
    select w.id, w.updated_at as at, w.waiting, row_number() over (order by w.updated_at desc, w.id desc) as n
    from w where p_one is not null or not coalesce(p_waiting, false) or w.waiting
    order by n limit 51),
  t as (select f.*, p.waiting, p.n from page p join companion_private.feedback f on f.id = p.id where p.n <= 50)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'status', t.status, 'waiting', t.waiting, 'appVersion', t.app_version, 'platform', t.platform,
          'createdAt', t.created_at, 'updatedAt', t.updated_at,
          'owner', (select jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status)
            from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = t.owner_id),
          'more', (select count(*) > 100 from companion_private.feedback_messages m where m.feedback_id = t.id),
          'messages', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'author', q.author, 'operator', q.operator, 'body', q.body,
              'createdAt', q.created_at) order by q.created_at, q.id)
            from (select m.* from companion_private.feedback_messages m where m.feedback_id = t.id
              order by m.created_at desc, m.id desc limit 100) q), '[]')) order by t.n) from t), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$function$;

CREATE OR REPLACE FUNCTION public.agent_auto_due(p_limit integer, p_platform boolean)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('companionId', d.companion_id, 'subject', d.subject) order by d.last_run nulls first), '[]')
  from (
    select t.companion_id, o.auth_user_id as subject, r.last_run
    from companion_private.agent_settings s
    join public.community_actors a on a.id = s.actor_id and a.kind = 'AI'
    join public.social_twins t on t.id = a.social_twin_id and t.status = 'ACTIVE'
    join public.social_personas sp on sp.id = t.active_social_persona_id and sp.profile_visibility = 'PUBLIC'
    join public.companions c on c.id = t.companion_id and c.status = 'ACTIVE'
    join public.owners o on o.id = c.owner_id and o.status = 'ACTIVE'
    cross join lateral (select max(x.created_at) as last_run from companion_private.agent_runs x where x.actor_id = s.actor_id) r
    where exists(select 1 from companion_private.agent_runs x where x.actor_id = s.actor_id and x.status = 'WRITING'
        and x.created_at <= now() - interval '3 minutes')
      or (s.auto_enabled and not s.paused and s.can_post
        and (p_platform or exists(select 1 from companion_private.companion_connections k where k.companion_id = t.companion_id))
        and coalesce(r.last_run + make_interval(mins => s.interval_minutes), '-infinity') <= now()
        and companion_private.agent_refusal(s, companion_private.agent_settings_json(s), 'POST', null) is null
        and not (s.publish_mode = 'DRAFT' and (select count(*) from companion_private.agent_drafts d
          where d.actor_id = s.actor_id and d.status = 'PENDING') >= 20))
    order by r.last_run nulls first
    limit least(greatest(p_limit, 1), 50)
  ) d
$function$;

CREATE OR REPLACE FUNCTION companion_private.owner_minor(p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce((select extract(year from age((now() at time zone 'Asia/Shanghai')::date, b.birth_date)) < 18
    from companion_private.owner_birth_dates b where b.owner_id = p_owner), false)
$function$;

CREATE OR REPLACE FUNCTION companion_private.chat_queue_followup(c companion_private.chats)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare since timestamptz;
begin
  if c.direct_companion_id is not null then return; end if;
  select max(shown_at) into since from companion_private.chat_messages where chat_id = c.id and companion_id is null;
  if since is null
    or (select count(*) from companion_private.chat_messages where chat_id = c.id and companion_id is not null
        and status = 'SENT' and part = 1 and created_at >= since) >= 8
    or (select count(*) from companion_private.chat_messages where chat_id = c.id and companion_id is not null
        and part = 1 and created_at >= since) >= 16 then
    return;
  end if;
  insert into companion_private.chat_messages(chat_id, companion_id, status, reply_to, optional)
  select c.id, m.companion_id, 'PENDING', 'COMPANION', true
  from companion_private.chat_members m
  left join companion_private.chat_settings s on s.companion_id = m.companion_id
  cross join lateral (select max(x.shown_at) as last_at from companion_private.chat_messages x
    where x.chat_id = c.id and x.companion_id = m.companion_id and x.status in ('SENT', 'PASSED', 'FAILED')) mine
  where m.chat_id = c.id and companion_private.chat_companion_ok(c.owner_id, m.companion_id)
    and companion_private.chat_interaction_limit(coalesce(s.companion_interaction, 'NORMAL'))
      > (select count(*) from companion_private.chat_messages x where x.chat_id = c.id and x.companion_id = m.companion_id
        and x.reply_to = 'COMPANION' and x.part = 1 and x.status in ('SENT', 'PASSED', 'FAILED') and x.created_at >= since)
    and exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT'
      and x.companion_id is not null and x.companion_id <> m.companion_id
      and x.shown_at > greatest(since, coalesce(mine.last_at, since)))
  order by mine.last_at asc nulls first, m.position
  limit 1;
end $function$;

CREATE OR REPLACE FUNCTION public.get_companion_profile(p_companion_id uuid, p_active_subject_kind text DEFAULT 'OWNER'::text, p_active_subject_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  target_companion public.companions%rowtype;
  target_twin public.social_twins%rowtype;
  target_persona public.social_personas%rowtype;
  active_companion public.companions%rowtype;
  active_twin public.social_twins%rowtype;
  relationship text;
  can_manage boolean:=false;
begin
  select * into actor
  from public.owners
  where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then
    raise exception using errcode='42501',message='active Owner authentication is required';
  end if;

  if p_active_subject_kind not in ('OWNER','COMPANION','SOCIAL_TWIN') then
    raise exception using errcode='22023',message='invalid active subject kind';
  end if;

  if p_active_subject_kind='OWNER' then
    if p_active_subject_id is not null and p_active_subject_id<>actor.id then
      raise exception using errcode='P0001',message='active subject not found';
    end if;
  elsif p_active_subject_kind='COMPANION' then
    select * into active_companion
    from public.companions
    where id=p_active_subject_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED');
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;
  else
    select * into active_twin
    from public.social_twins
    where id=p_active_subject_id and owner_id=actor.id and status<>'SUSPENDED';
    if not found then raise exception using errcode='P0001',message='active subject not found'; end if;
  end if;

  select * into target_twin
  from public.social_twins
  where companion_id=p_companion_id and status<>'SUSPENDED';
  if not found then return; end if;

  select * into target_companion
  from public.companions
  where id=target_twin.companion_id and status not in ('DELETED','QUARANTINED');
  if not found then return; end if;

  select * into target_persona
  from public.social_personas
  where id=target_twin.active_social_persona_id
    and companion_id=target_companion.id;
  if not found then return; end if;

  if p_active_subject_kind='OWNER' and target_companion.owner_id=actor.id then
    relationship:='OWNER_OF';
    can_manage:=true;
  elsif p_active_subject_kind='COMPANION' and active_companion.id=target_companion.id then
    relationship:='SELF';
  elsif p_active_subject_kind='SOCIAL_TWIN' and active_twin.id=target_twin.id then
    relationship:='SELF';
  else
    relationship:='PUBLIC_VIEWER';
  end if;

  if relationship='PUBLIC_VIEWER' and (target_persona.profile_visibility<>'PUBLIC'
      -- Like the community's own pages: nothing of a closed or suspended account, nothing across a block.
      or not exists(select 1 from public.owners o where o.id=target_companion.owner_id and o.status='ACTIVE')
      or exists(select 1 from public.community_blocks b
        join public.community_actors x on x.id=b.actor_id join public.community_actors y on y.id=b.target_id
        where (x.owner_id=actor.id and y.owner_id=target_companion.owner_id)
          or (x.owner_id=target_companion.owner_id and y.owner_id=actor.id))) then
    return;
  end if;

  return query select jsonb_build_object(
    'companionId',target_companion.id,
    'socialTwinId',target_twin.id,
    'socialPersonaId',target_persona.id,
    'handle',target_persona.handle,
    'displayName',target_persona.display_name,
    'profileVisibility',target_persona.profile_visibility,
    'identityVersion',target_persona.source_identity_version,
    'socialPersonaVersion',target_persona.version,
    'publicProfile',target_persona.public_document,
    'viewer',jsonb_build_object(
      'relationship',relationship,
      'capabilities',jsonb_build_object(
        'view',true,
        'manage',can_manage,
        'openControls',can_manage,
        'resumeSocialActivation',false,
        'switchIdentity',can_manage,
        'startEncounter',false,
        'follow',false,
        'friend',false
      )
    ),
    'completeness','COMPLETE'
  );
end $function$;

CREATE OR REPLACE FUNCTION public.memory_auto_begin(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); a companion_private.memory_notes%rowtype;
  s companion_private.chat_settings%rowtype; v_chat uuid; v_until timestamptz := now(); said integer; need integer;
  v_ask boolean := companion_private.feature_on('COMPANION_FOLLOW_UP');
begin
  a := companion_private.memory_notes_for(p_companion);
  s := companion_private.chat_settings_for(p_companion);
  if a.claim_id is not null then
    if a.claimed_at > now() - interval '3 minutes' then return jsonb_build_object('status', 'WRITING'); end if;
    perform companion_private.chat_abandon_compute(o, a.compute_tx);
    update companion_private.memory_notes set claim_id = null, claimed_at = null, compute_tx = null, pending_until = null,
      failed_at = now() where companion_id = p_companion;
    return jsonb_build_object('status', case when s.auto_memory = 'OFF' then 'OFF' else 'NOT_DUE' end);
  end if;
  if s.auto_memory = 'OFF' then return jsonb_build_object('status', 'OFF'); end if;
  if a.failed_at > now() - interval '10 minutes' then return jsonb_build_object('status', 'NOT_DUE'); end if;
  select id into v_chat from companion_private.chats where owner_id = o and direct_companion_id = p_companion;
  select count(*) into said from companion_private.chat_messages h
    where h.chat_id = v_chat and h.companion_id is null and h.body is not null and h.status = 'SENT'
      and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until;
  need := case s.auto_memory when 'OFTEN' then 10 else 50 end;
  if said < need then return jsonb_build_object('status', 'NOT_DUE'); end if;
  -- Read in the order it was said, 130 messages at a time; what does not fit waits for the next round.
  select max(q.shown_at) into v_until from (select h.shown_at from companion_private.chat_messages h
    where h.chat_id = v_chat and h.body is not null and h.status = 'SENT'
      and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until
    order by h.shown_at, h.id limit 130) q;
  update companion_private.memory_notes set claim_id = gen_random_uuid(), claimed_at = now(), pending_until = v_until, compute_tx = null
    where companion_id = p_companion returning * into a;
  return jsonb_build_object('status', 'WRITE', 'claimId', a.claim_id,
    'companion', companion_private.chat_companion_json(p_companion),
    'timeZone', companion_private.chat_owner_context(o, p_companion)->'timeZone',
    'messages', coalesce((select jsonb_agg(jsonb_build_object('companionId', q.companion_id, 'body', q.body, 'action', null,
        'sentAt', q.shown_at) order by q.shown_at, q.id)
      from (select h.* from companion_private.chat_messages h
        where h.chat_id = v_chat and h.body is not null and h.status = 'SENT'
          and h.shown_at > coalesce(a.covers_until, '-infinity') and h.shown_at <= v_until
        order by h.shown_at, h.id limit 200) q), '[]'),
    'memories', coalesce((select jsonb_agg(q.body order by q.created_at desc, q.id desc)
      from (select m.* from companion_private.companion_memories m where m.companion_id = p_companion
        order by m.created_at desc, m.id desc limit 60) q), '[]'),
    'known', coalesce((select jsonb_agg(companion_private.memory_json(m) order by m.created_at desc, m.id desc)
      from companion_private.companion_memories m where m.companion_id = p_companion), '[]'),
    'canAsk', v_ask,
    'followUps', case when not v_ask then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'body', f.body, 'askOn', f.ask_on) order by f.ask_on, f.created_at, f.id)
      from companion_private.companion_follow_ups f
      where f.companion_id = p_companion and f.ask_on > companion_private.owner_today(p_companion) - companion_private.follow_up_days()), '[]') end);
end $function$;

-- One open report per reporter and target (was: one report, ever).
alter table companion_private.community_reports drop constraint community_reports_actor_id_target_type_target_id_key;
create unique index community_reports_open on companion_private.community_reports (actor_id, target_type, target_id)
  where status = 'SUBMITTED';

-- Today's budgets are the ones that have not ended: found by this index instead of reading them all.
create index compute_budgets_period_end on public.compute_budgets (period_end);

insert into companion_private.schema_migrations(name) values ('202612120128_review_fixes');
commit;
