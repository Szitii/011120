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
-- 9. The day's voice messages (60 from the Companions, 100 recordings of the Owner's) were counted from
--    the messages still in the chats, so deleting the chat or recalling a message gave them back, and
--    the speech service is paid for by the platform. They are now counted from the calls that were paid
--    for (voice_usage). A sample of a voice is marked as one and does not count. A recording sent again
--    with the same key is answered from what is stored, before it is recognised a second time.
-- 10. A local agent's answer was refused when it took more than two minutes, although nobody else had
--     taken the turn: a slow model on the Owner's own machine could never answer (three tries, then failed).
-- 11. Booking a call locks the Owner's wallet and then the day's budget; settling one locked the budget
--     and then the wallet. With the wallet on, two calls of one Owner could wait for each other (the
--     database ends one of them with an error). Settling now takes them in the same order as booking.
-- 12. A Companion's public name with a quotation mark or a backslash in it came out with the JSON
--     escapes in it (A"B became A\"B).
-- 13. The fraction of a cent a call costs was carried from one settlement to the next in the server's
--     memory, one number for everybody. It is now kept per Owner, here (cost_carry): chat_settle takes
--     the real cost and books the whole cents, so each Owner's ledger and wallet add up on their own.
-- 14. A step of a reply whose settlement failed stayed open when the next step was booked over it:
--     nothing closed it any more, and its wallet hold was never released.
-- 15. A message to a Companion whose local agent is not running showed "typing" until the agent came
--     back, however long that was. It still waits for the agent (that is the Owner's choice), but
--     "typing" is shown only once the agent has taken the turn.
-- 16. Small ones: two Companions could end up with one handle when both asked at the same moment; a
--     word of more than 32 characters after # became a topic of its first 32; a card approved into
--     the same Companion twice added its memories twice.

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

-- Which SPEAK rows are a sample of a voice (GET /v0/voices/{id}) and not a voice message: paid for like one,
-- counted on the cost page like one, but not one of the Owner's voice messages of the day.
alter table companion_private.voice_usage add column sample boolean not null default false;
create index voice_usage_owner on companion_private.voice_usage (owner_id, created_at);

drop function public.voice_usage_add(text, integer);
create function public.voice_usage_add(p_kind text, p_amount integer, p_sample boolean default false)
returns void language sql security definer set search_path = '' as $$
  insert into companion_private.voice_usage(owner_id, kind, amount, sample)
    values (companion_private.chat_owner(), p_kind, greatest(coalesce(p_amount, 0), 0), coalesce(p_sample, false))
$$;
revoke all on function public.voice_usage_add(text, integer, boolean) from public, anon, authenticated;
grant execute on function public.voice_usage_add(text, integer, boolean) to companion_api;

-- Today's voice messages are the calls to the speech service that were paid for today, not the
-- messages still in the chats: recalling one or deleting the chat gives nothing back.
create or replace function companion_private.chat_voice_used(p_owner boolean)
returns bigint language sql stable security definer set search_path = '' as $$
  select count(*) from companion_private.voice_usage u
  where u.owner_id = companion_private.chat_owner() and u.kind = case when p_owner then 'HEAR' else 'SPEAK' end
    and not u.sample and u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'
$$;

-- The answer chat_send_voice gave for this key, or null: asked before a recording is recognised, so
-- that the app asking again (it missed the answer) is not recognised, paid for and counted twice.
create function public.chat_voice_sent(p_chat uuid, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype;
begin
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if not found then return null; end if;
  return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
end $$;
revoke all on function public.chat_voice_sent(uuid, text) from public, anon, authenticated;
grant execute on function public.chat_voice_sent(uuid, text) to companion_api;

CREATE OR REPLACE FUNCTION public.chat_send_voice(p_chat uuid, p_body text, p_key text, p_audio jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; sent jsonb;
begin
  c := companion_private.chat_for(p_chat);
  select * into m from companion_private.chat_messages where chat_id = c.id and key_hash = p_key;
  if found then
    return jsonb_build_object('message', companion_private.chat_message_json(m)) || companion_private.chat_progress(c);
  end if;
  if p_audio is null or jsonb_typeof(p_audio) <> 'object' then
    raise exception using errcode='22023', message='invalid voice message';
  end if;
  -- The day's limit is asked before the recording is recognised (chat_voice_left): by now it is paid for
  -- and counted, and refusing the message would only lose it.
  sent := public.chat_send(p_chat, p_body, '{}', p_key);
  insert into companion_private.chat_audio(message_id, mime, duration_ms, characters, bytes)
    values ((sent -> 'message' ->> 'id')::uuid, p_audio ->> 'mime', (p_audio ->> 'durationMs')::integer, 0,
      decode(p_audio ->> 'data', 'base64'));
  select * into m from companion_private.chat_messages where id = (sent -> 'message' ->> 'id')::uuid;
  return sent || jsonb_build_object('message', companion_private.chat_message_json(m));
end $function$;

CREATE OR REPLACE FUNCTION public.local_agent_reply(p_key uuid, p_reply uuid, p_claim uuid, p_hash text, p_bodies text[], p_blocked boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; result jsonb;
  v_empty boolean := coalesce(cardinality(p_bodies), 0) = 0; v_note text;
begin
  k := companion_private.local_agent_key(p_key, 'CHAT_REPLY');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return jsonb_build_object('accepted', false); end if;
  select * into m from companion_private.chat_messages where id = p_reply and local_agent_key = k.id and chat_id = c.id;
  if not found then return jsonb_build_object('accepted', false); end if;
  if m.local_agent_result is not null then
    return jsonb_build_object('accepted', m.local_agent_result = p_hash);
  end if;
  -- The claim is still this agent's until the turn is handed out again (local_agent_claim, after two minutes
  -- and only when it asks): an answer that took longer is taken, as chat_finish takes the platform's.
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim then
    return jsonb_build_object('accepted', false);
  end if;
  if m.reply_to = 'REMINDER' and (p_blocked or v_empty) then
    select note into v_note from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
  end if;
  result := public.chat_finish(p_reply, p_claim,
    case when v_note is not null then 'SENT' when p_blocked then 'BLOCKED'
      when v_empty then case when m.optional then 'PASSED' else 'ERROR' end else 'SENT' end,
    case when v_note is not null then array['提醒你：' || v_note] when p_blocked or v_empty then null else p_bodies end);
  if (result->>'accepted')::boolean then
    update companion_private.chat_messages set local_agent_result = p_hash where id = p_reply;
  end if;
  return result;
end $function$;

-- What an Owner's calls cost below one cent, kept until it adds up to a cent (see chat_settle).
create table companion_private.cost_carry (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  minor numeric not null check (minor >= 0)
);
alter table companion_private.cost_carry enable row level security;
alter table companion_private.cost_carry force row level security;
revoke all on companion_private.cost_carry from public, anon, authenticated;

drop function public.chat_settle(uuid, bigint, bigint, bigint, boolean);
CREATE OR REPLACE FUNCTION public.chat_settle(p_transaction uuid, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor numeric, p_ok boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); v_due numeric; v_cost bigint;
begin
  -- The wallet before the budget, the order compute_book takes them in: the other way round, two calls
  -- of one Owner (one booking, one settling) wait for each other. Only a call with a hold has a wallet to lock.
  perform 1 from companion_private.wallets w where w.owner_id = o and exists(select 1
    from companion_private.wallet_holds h where h.compute_tx = p_transaction and h.owner_id = o) for update;
  perform 1 from public.compute_transactions where id = p_transaction and owner_id = o
    and trigger_event_type in ('CHAT_MESSAGE', 'DIARY_ENTRY', 'COMMUNITY_POST', 'CHAT_MEMORY', 'COMPANION_LIFE') for update;
  if not found then raise exception using errcode='P0001', message='chat compute transaction not found'; end if;
  if (select status from public.compute_ledger_entries where transaction_id = p_transaction order by sequence desc limit 1) <> 'STARTED' then
    return jsonb_build_object('settled', false);
  end if;
  if p_cost_minor is null or not (p_cost_minor >= 0 and p_cost_minor <= 1000000000) then
    raise exception using errcode='22023', message='invalid compute settlement';
  end if;
  -- The ledger, the day's budget and the wallet count whole cents; most calls cost a fraction of one.
  -- The server sends the real cost, and what is below a cent stays with this Owner until it adds up:
  -- the cents booked are what was spent, and a cheap call does not take a whole cent each time.
  if p_ok then
    insert into companion_private.cost_carry as k (owner_id, minor) values (o, p_cost_minor)
      on conflict (owner_id) do update set minor = k.minor + excluded.minor returning k.minor into v_due;
    v_cost := floor(v_due);
    update companion_private.cost_carry set minor = v_due - v_cost where owner_id = o;
  else
    v_cost := ceil(p_cost_minor);
  end if;
  perform companion_private.settle_compute_transaction(o, p_transaction, p_input_tokens, p_output_tokens, v_cost,
    case when p_ok then 'SUCCEEDED' else 'FAILED' end, case when p_ok then null else 'PROVIDER_ERROR' end, null);
  perform companion_private.wallet_close(p_transaction, case when p_ok then v_cost end);
  return jsonb_build_object('settled', true);
end $function$;

revoke all on function public.chat_settle(uuid, bigint, bigint, numeric, boolean) from public, anon, authenticated;
grant execute on function public.chat_settle(uuid, bigint, bigint, numeric, boolean) to companion_api;

CREATE OR REPLACE FUNCTION public.chat_reserve(p_reply uuid, p_claim uuid, p_purpose text, p_provider text, p_model text, p_pricing_version text, p_input_tokens bigint, p_output_tokens bigint, p_cost_minor bigint, p_trace text, p_step text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c companion_private.chats%rowtype; m companion_private.chat_messages%rowtype; v_chat uuid; result jsonb;
begin
  if p_purpose is null or p_purpose not in ('REPLY', 'DECIDE') or p_step is null or p_step !~ '^[a-z0-9:-]{0,60}$' then
    raise exception using errcode='22023', message='invalid purpose';
  end if;
  select chat_id into v_chat from companion_private.chat_messages where id = p_reply;
  select * into c from companion_private.chats where id = v_chat and owner_id = companion_private.chat_owner() for update;
  if not found then return jsonb_build_object('decision', 'STALE'); end if;
  select * into m from companion_private.chat_messages where id = p_reply;
  if m.status <> 'PENDING' or m.claim_id is distinct from p_claim then return jsonb_build_object('decision', 'STALE'); end if;
  -- A step of this reply whose settlement never arrived (looking at a picture, say): closed, as a failed
  -- call, before the next one is booked over it. Left open, nothing would ever close it, and its
  -- wallet hold would never be given back. The spending cap first, the order compute_book takes its locks in.
  if m.compute_tx is not null and (select e.status from public.compute_ledger_entries e
      where e.transaction_id = m.compute_tx order by e.sequence desc limit 1) in ('RESERVED', 'STARTED') then
    perform 1 from companion_private.platform_spend_cap for update;
    perform companion_private.chat_abandon_compute(c.owner_id, m.compute_tx);
  end if;
  result := companion_private.compute_book(c.owner_id, m.companion_id,
    case p_purpose when 'REPLY' then 'OWNER_DIRECT_RESPONSE' else 'CHAT_TURN_DECISION' end, 'CHAT_MESSAGE', m.id, 'CHAT',
    m.reply_to in ('SELF', 'REMINDER'),
    p_provider, p_model, p_pricing_version, p_input_tokens, p_output_tokens, p_cost_minor, 'chat/1', 'chat-history/1', 'chat-router/1',
    p_trace, m.attempts, encode(sha256(convert_to(m.claim_id::text || ':' || p_purpose || case when p_step = '' then '' else ':' || p_step end,'UTF8')), 'hex'));
  if result->>'decision' = 'RESERVED' then
    update companion_private.chat_messages set compute_tx = (result->>'transactionId')::uuid where id = m.id;
  end if;
  return result;
end $function$;

CREATE OR REPLACE FUNCTION companion_private.chat_abandon_compute(p_owner uuid, p_tx uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.compute_transactions%rowtype; latest text;
begin
  -- The wallet before the budget, as in chat_settle.
  perform 1 from companion_private.wallets w where w.owner_id = p_owner and exists(select 1
    from companion_private.wallet_holds h where h.compute_tx = p_tx and h.owner_id = p_owner) for update;
  select * into t from public.compute_transactions where id = p_tx and owner_id = p_owner for update;
  if not found then return; end if;
  select status into latest from public.compute_ledger_entries where transaction_id = p_tx order by sequence desc limit 1;
  if latest = 'STARTED' then
    perform companion_private.settle_compute_transaction(p_owner, p_tx, t.estimated_input_tokens, t.max_output_tokens,
      t.reserved_cost_minor, 'FAILED', 'CHAT_ABANDONED', null);
  elsif latest = 'RESERVED' then
    perform companion_private.release_compute_transaction(p_owner, p_tx, 'CHAT_ABANDONED');
  end if;
  perform companion_private.wallet_close(p_tx, null);
end $function$;

CREATE OR REPLACE FUNCTION companion_private.chat_progress(c companion_private.chats)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'typing', case when exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT' and x.shown_at > now())
      then coalesce((select jsonb_agg(distinct x.companion_id) from companion_private.chat_messages x
        where x.chat_id = c.id and x.status = 'SENT' and x.typing_at <= now() and x.shown_at > now()), '[]')
      else coalesce((select case when not x.optional and x.typing_at <= now()
          -- A turn that waits for the Owner's own agent is being written once the agent has taken it.
          and (x.local_agent_key is null or x.claimed_at > now() - interval '2 minutes') then jsonb_build_array(x.companion_id) end
        from companion_private.chat_messages x
        join companion_private.chat_members m on m.chat_id = x.chat_id and m.companion_id = x.companion_id
        where x.chat_id = c.id and x.status = 'PENDING' order by x.created_at, m.position, x.id limit 1), '[]') end,
    'recording', coalesce((select jsonb_agg(distinct x.companion_id) from companion_private.chat_messages x
      join companion_private.chat_audio a on a.message_id = x.id
      where x.chat_id = c.id and x.status = 'SENT' and x.typing_at <= now() and x.shown_at > now()), '[]'),
    'replying', exists(select 1 from companion_private.chat_messages x where x.chat_id = c.id
      and (x.status = 'PENDING' or x.shown_at > now())))
    || coalesce((select jsonb_build_object('activities', x.activities) from companion_private.chat_messages x
      where x.chat_id = c.id and (x.status = 'PENDING' or x.shown_at > now())
        and x.activities is not null and jsonb_array_length(x.activities) > 0
      order by x.created_at, x.id limit 1), '{}'::jsonb)
$function$;

CREATE OR REPLACE FUNCTION public.project_and_activate_social_twin(p_companion_id uuid, p_source_identity_version_id uuid, p_handle text, p_profile_visibility text, p_autonomy_mode text, p_selections jsonb, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  companion_row public.companions%rowtype;
  identity_row public.companion_identities%rowtype;
  previous_persona public.social_personas%rowtype;
  persona_row public.social_personas%rowtype;
  twin_row public.social_twins%rowtype;
  replay companion_private.social_projection_idempotency%rowtype;
  selection jsonb;
  source_field text;
  target_field text;
  source_value jsonb;
  manifest jsonb:='[]'::jsonb;
  public_doc jsonb:='{}'::jsonb;
  display_name text;
  normalized_handle text:=lower(btrim(p_handle));
  next_version integer;
  new_persona_id uuid:=gen_random_uuid();
  new_twin_id uuid:=gen_random_uuid();
  persona_hash text;
  approved_at timestamptz:=statement_timestamp();
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;

  if p_idempotency_key_hash!~'^[a-f0-9]{64}$' or p_request_hash!~'^[a-f0-9]{64}$'
    or normalized_handle!~'^[a-z0-9_]{3,30}$'
    or p_profile_visibility not in ('PRIVATE','FRIENDS','PUBLIC')
    or p_autonomy_mode not in ('QUIET','NORMAL','ACTIVE','CUSTOM')
    or p_selections is null or jsonb_typeof(p_selections)<>'array' or jsonb_array_length(p_selections)<1 then
    raise exception using errcode='22023',message='invalid Social Persona projection request';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into replay from companion_private.social_projection_idempotency
   where owner_id=actor.id and idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if replay.request_hash<>p_request_hash then
      raise exception using errcode='23505',message='Social projection idempotency key reused with a different request';
    end if;
    select * into persona_row from public.social_personas where id=replay.persona_id and owner_id=actor.id;
    select * into twin_row from public.social_twins where id=replay.twin_id and owner_id=actor.id;
    return query select companion_private.social_projection_payload(persona_row,twin_row);
    return;
  end if;

  select * into companion_row from public.companions
   where id=p_companion_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED')
   for update;
  if not found then raise exception using errcode='P0001',message='Companion not found for authenticated Owner'; end if;

  select * into identity_row from public.companion_identities
   where id=p_source_identity_version_id
     and companion_id=companion_row.id
     and owner_id=actor.id;
  if not found then raise exception using errcode='P0001',message='Companion identity not found'; end if;
  if companion_row.current_identity_version_id<>identity_row.id then
    raise exception using errcode='23505',message='Social Persona must project from current approved identity';
  end if;

  if exists(
    select 1 from public.social_handles h
    where h.handle=normalized_handle and h.companion_id<>p_companion_id
  ) then raise exception using errcode='23505',message='Social handle is already in use'; end if;

  if exists(
    select 1 from public.social_handles h
    where h.companion_id=p_companion_id and h.handle<>normalized_handle
  ) then raise exception using errcode='23505',message='Existing Companion social handle cannot be silently replaced'; end if;

  for selection in select value from jsonb_array_elements(p_selections) loop
    source_field:=selection->>'sourceField';
    target_field:=selection->>'targetField';
    if source_field is null or target_field is null then
      raise exception using errcode='22023',message='Projection selection is incomplete';
    end if;
    if not (
      (source_field='displayName' and target_field='displayName') or
      (source_field='identitySummary' and target_field='bio') or
      (source_field='personaTraits' and target_field='publicTraits') or
      (source_field='speakingStyle' and target_field='publicVoice') or
      (source_field='values' and target_field='publicInterests') or
      (source_field='boundaries' and target_field='publicBoundaries')
    ) then raise exception using errcode='22023',message='Projection mapping is not allowlisted'; end if;

    if exists(select 1 from jsonb_array_elements(manifest) m where m->>'targetField'=target_field) then
      raise exception using errcode='22023',message='A public projection target may appear only once';
    end if;

    source_value:=case source_field
      when 'displayName' then to_jsonb(identity_row.display_name)
      else identity_row.identity_document->source_field
    end;
    if source_value is null or source_value='null'::jsonb then
      raise exception using errcode='22023',message='Selected identity field has no approved value';
    end if;

    if target_field='displayName' then
      display_name:=source_value #>> '{}';
    else
      public_doc:=public_doc||jsonb_build_object(target_field,source_value);
    end if;

    manifest:=manifest||jsonb_build_array(jsonb_build_object(
      'sourceField',source_field,
      'targetField',target_field,
      'sourceValueHash',encode(sha256(convert_to(source_value::text,'UTF8')),'hex')
    ));
  end loop;

  if display_name is null or btrim(display_name)='' then
    raise exception using errcode='22023',message='Display name requires explicit projection selection';
  end if;

  select * into previous_persona
    from public.social_personas
   where companion_id=p_companion_id and owner_id=actor.id
   order by version desc limit 1;
  next_version:=coalesce(previous_persona.version,0)+1;

  insert into public.social_handles(handle,owner_id,companion_id)
  values(normalized_handle,actor.id,p_companion_id)
  on conflict(handle) do nothing;
  -- Two Companions asking for one free handle at the same moment both passed the check above.
  if not exists(select 1 from public.social_handles h where h.handle=normalized_handle and h.companion_id=p_companion_id) then
    raise exception using errcode='23505',message='Social handle is already in use';
  end if;

  persona_hash:=encode(sha256(convert_to(jsonb_build_object(
    'companionId',p_companion_id,
    'version',next_version,
    'handle',normalized_handle,
    'displayName',display_name,
    'publicDocument',public_doc,
    'profileVisibility',p_profile_visibility,
    'sourceIdentityVersionId',identity_row.id,
    'sourceIdentityVersion',identity_row.version,
    'projectionManifest',manifest
  )::text,'UTF8')),'hex');

  insert into public.social_personas(
    id,owner_id,companion_id,version,handle,display_name,public_document,profile_visibility,
    source_identity_version_id,source_identity_version,source_identity_content_hash,projection_manifest,
    supersedes_social_persona_id,content_hash,approved_by_owner_at
  ) values(
    new_persona_id,actor.id,p_companion_id,next_version,normalized_handle,display_name,public_doc,p_profile_visibility,
    identity_row.id,identity_row.version,identity_row.content_hash,manifest,
    previous_persona.id,persona_hash,approved_at
  ) returning * into persona_row;

  select * into twin_row from public.social_twins
   where companion_id=p_companion_id and owner_id=actor.id for update;
  if found then
    update public.social_twins
      set active_social_persona_id=persona_row.id,autonomy_mode=p_autonomy_mode,updated_at=approved_at -- status kept (fix 1)
      where id=twin_row.id
      returning * into twin_row;
  else
    insert into public.social_twins(id,owner_id,companion_id,active_social_persona_id,status,autonomy_mode,created_at,updated_at)
    values(new_twin_id,actor.id,p_companion_id,persona_row.id,'ACTIVE',p_autonomy_mode,approved_at,approved_at)
    returning * into twin_row;
  end if;

  insert into public.companion_controls(
    owner_id,companion_id,social_twin_visibility,social_autonomy_mode,memory_sharing_scope,notifications_enabled,updated_at
  ) values(
    actor.id,p_companion_id,p_profile_visibility,p_autonomy_mode,'PERMISSION_GATED_SOCIAL_ONLY',true,approved_at
  )
  on conflict(owner_id,companion_id) do update set
    social_twin_visibility=excluded.social_twin_visibility,
    social_autonomy_mode=excluded.social_autonomy_mode,
    revision=public.companion_controls.revision+1,
    updated_at=excluded.updated_at;

  insert into companion_private.social_projection_idempotency(
    owner_id,idempotency_key_hash,request_hash,persona_id,twin_id
  ) values(actor.id,p_idempotency_key_hash,p_request_hash,persona_row.id,twin_row.id);

  insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values
    (gen_random_uuid(),actor.id,p_companion_id,'OWNER',actor.id,'SOCIAL_PERSONA_PROJECTED','SOCIAL_PERSONA',persona_row.id,persona_row.content_hash,approved_at),
    (gen_random_uuid(),actor.id,p_companion_id,'OWNER',actor.id,'SOCIAL_PERSONA_ACTIVATED','SOCIAL_TWIN',twin_row.id,
      encode(sha256(convert_to(jsonb_build_object('activeSocialPersonaId',twin_row.active_social_persona_id,'autonomyMode',twin_row.autonomy_mode,'status',twin_row.status)::text,'UTF8')),'hex'),
      approved_at);

  return query select companion_private.social_projection_payload(persona_row,twin_row);
end $function$;

CREATE OR REPLACE FUNCTION companion_private.community_topic_names(p_body text)
 RETURNS TABLE(name text, display text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select x.name, x.display from (
    select lower(t.m[1]) as name, t.m[1] as display, t.n,
      row_number() over (partition by lower(t.m[1]) order by t.n) as r
    from regexp_matches(coalesce(p_body, ''),
      '(?:^|[[:space:] 　,，。！？；：、()（）「」『』\[\]])#([^[:space:] 　#.,，。！？；：、()（）「」『』\[\]]{1,32})(?=$|[[:space:] 　#.,，。！？；：、()（）「」『』\[\]])',
      'g') with ordinality t(m, n)) x
  where x.r = 1 order by x.n limit 5
$function$;

CREATE OR REPLACE FUNCTION public.approve_companion_import(p_import_id uuid, p_approved_candidate_ids text[], p_companion_id uuid, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor public.owners%rowtype;
  import_row companion_private.companion_imports%rowtype;
  existing companion_private.approval_idempotency%rowtype;
  companion_row public.companions%rowtype;
  current_identity public.companion_identities%rowtype;
  identity_row public.companion_identities%rowtype;
  candidate jsonb;
  identity_doc jsonb:='{}'::jsonb;
  source_manifest jsonb;
  display_name text;
  next_version integer;
  new_companion_id uuid;
  new_identity_id uuid:=gen_random_uuid();
  content_hash text;
  approved_at timestamptz:=statement_timestamp();
  memories text[]:='{}';
  world jsonb:='[]'::jsonb;
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_idempotency_key_hash!~'^[a-f0-9]{64}$' or p_request_hash!~'^[a-f0-9]{64}$'
    or p_approved_candidate_ids is null or cardinality(p_approved_candidate_ids)<1
    or (select count(*) from unnest(p_approved_candidate_ids) x)<>(select count(distinct x) from unnest(p_approved_candidate_ids) x) then
    raise exception using errcode='22023',message='invalid Companion import approval';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.approval_idempotency where owner_id=actor.id and idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.request_hash<>p_request_hash then raise exception using errcode='23505',message='Companion approval idempotency key reused with a different request'; end if;
    select * into identity_row from public.companion_identities where id=existing.identity_id and owner_id=actor.id;
    return query select companion_private.identity_payload(identity_row); return;
  end if;

  select * into import_row from companion_private.companion_imports where id=p_import_id and owner_id=actor.id for update;
  if not found then raise exception using errcode='P0001',message='Companion import not found'; end if;
  if import_row.status<>'REVIEWABLE' or import_row.normalized_draft is null then
    raise exception using errcode='55000',message='only a reviewable Companion import may be approved';
  end if;

  foreach candidate in array array(select value from jsonb_array_elements(import_row.normalized_draft->'candidates')) loop
    if (candidate->>'id')=any(p_approved_candidate_ids) then
      if coalesce((candidate->>'approvable')::boolean,false) is not true then
        raise exception using errcode='22023',message='blocked identity candidate cannot be approved';
      end if;
      if candidate->>'field'='memory' then
        memories:=memories||(candidate->>'value');
      elsif candidate->>'field'='worldEntry' then
        world:=world||jsonb_build_array(candidate->'value');
      else
        identity_doc:=identity_doc||jsonb_build_object(candidate->>'field',candidate->'value');
      end if;
      if candidate->>'field'='displayName' then display_name:=candidate->>'value'; end if;
    end if;
  end loop;

  if display_name is null or btrim(display_name)='' then
    raise exception using errcode='22023',message='display name candidate must be explicitly approved';
  end if;
  if exists(
    select 1 from unnest(p_approved_candidate_ids) requested
    where not exists(select 1 from jsonb_array_elements(import_row.normalized_draft->'candidates') c where c->>'id'=requested)
  ) then raise exception using errcode='22023',message='approval references an unknown candidate'; end if;

  if p_companion_id is null then
    new_companion_id:=gen_random_uuid();
    insert into public.companions(id,owner_id,status,origin_type,private_runtime_enabled)
    values(new_companion_id,actor.id,'ACTIVE','IMPORTED_CARD',false)
    returning * into companion_row;
  else
    select * into companion_row from public.companions where id=p_companion_id and owner_id=actor.id and status not in ('DELETED','QUARANTINED') for update;
    if not found then raise exception using errcode='P0001',message='Companion not found for authenticated Owner'; end if;
    new_companion_id:=companion_row.id;
  end if;

  if companion_row.current_identity_version_id is not null then
    select * into current_identity from public.companion_identities
    where id=companion_row.current_identity_version_id and companion_id=companion_row.id and owner_id=actor.id;
  end if;
  next_version:=coalesce(current_identity.version,0)+1;
  source_manifest:=jsonb_build_object(
    'importId',import_row.id,'originalSha256',import_row.original_sha256,
    'parserVersion',import_row.parser_version,'policyVersion',import_row.policy_version,
    'approvedCandidateIds',(select jsonb_agg(x order by x) from unnest(p_approved_candidate_ids) x)
  );
  content_hash:=encode(sha256(convert_to((jsonb_build_object(
    'companionId',new_companion_id,'version',next_version,'displayName',display_name,
    'identityDocument',identity_doc,'sourceManifest',source_manifest
  ))::text,'UTF8')),'hex');

  insert into public.companion_identities(
    id,owner_id,companion_id,version,display_name,identity_document,source_manifest,content_hash,
    created_by,approved_by_owner_at,supersedes_identity_id
  ) values(
    new_identity_id,actor.id,new_companion_id,next_version,display_name,identity_doc,source_manifest,content_hash,
    'IMPORT_FIREWALL',approved_at,current_identity.id
  ) returning * into identity_row;

  update public.companions set current_identity_version_id=new_identity_id,updated_at=approved_at
  where id=new_companion_id and owner_id=actor.id;

  -- The approved memories, in card order, after the ones the Companion already has. One it already
  -- has word for word (the same card approved into it again) is not added twice.
  memories:=array(select m from unnest(memories) with ordinality t(m,i)
    where not exists(select 1 from companion_private.companion_memories e where e.companion_id=new_companion_id and e.body=m) order by i);
  if cardinality(memories)>0 then
    if (select count(*) from companion_private.companion_memories where companion_id=new_companion_id)+cardinality(memories)>200 then
      raise exception using errcode='55000',message='memory limit reached';
    end if;
    insert into companion_private.companion_memories(companion_id,body,source,import_id,created_at)
    select new_companion_id,m,'IMPORT',import_row.id,approved_at+(i*interval '1 microsecond')
    from unnest(memories) with ordinality t(m,i);
  end if;

  -- The approved world book entries, in card order, after the ones the Companion already has. An
  -- entry it already has word for word (the same card approved into it again) is not added twice.
  select coalesce(jsonb_agg(w order by i),'[]') into world from jsonb_array_elements(world) with ordinality t(w,i)
    where not exists(select 1 from companion_private.world_entries e where e.companion_id=new_companion_id
      and e.body=w->>'body' and e.keys=array(select jsonb_array_elements_text(w->'keys')));
  if jsonb_array_length(world)>0 then
    if (select count(*) from companion_private.world_entries where companion_id=new_companion_id)+jsonb_array_length(world)>100 then
      raise exception using errcode='55000',message='world entry limit reached';
    end if;
    insert into companion_private.world_entries(companion_id,keys,body,source,import_id,created_at,updated_at)
    select new_companion_id,array(select jsonb_array_elements_text(w->'keys')),w->>'body','IMPORT',import_row.id,
      approved_at+(i*interval '1 microsecond'),approved_at
    from jsonb_array_elements(world) with ordinality t(w,i);
  end if;

  update companion_private.companion_imports set
    companion_id=new_companion_id,status='APPROVED',
    status_history=status_history||'"APPROVED"'::jsonb,approved_identity_id=new_identity_id,updated_at=approved_at
  where id=import_row.id and owner_id=actor.id;

  insert into companion_private.approval_idempotency(owner_id,idempotency_key_hash,request_hash,identity_id)
  values(actor.id,p_idempotency_key_hash,p_request_hash,new_identity_id);

  insert into public.audit_events(id,owner_id,companion_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values(gen_random_uuid(),actor.id,new_companion_id,'OWNER',actor.id,'COMPANION_IDENTITY_APPROVED','COMPANION_IDENTITY',new_identity_id,content_hash,approved_at);

  return query select companion_private.identity_payload(identity_row);
end $function$;

-- One open report per reporter and target (was: one report, ever).
alter table companion_private.community_reports drop constraint community_reports_actor_id_target_type_target_id_key;
create unique index community_reports_open on companion_private.community_reports (actor_id, target_type, target_id)
  where status = 'SUBMITTED';

-- Today's budgets are the ones that have not ended: found by this index instead of reading them all.
create index compute_budgets_period_end on public.compute_budgets (period_end);

insert into companion_private.schema_migrations(name) values ('202612120129_review_fixes');
commit;
