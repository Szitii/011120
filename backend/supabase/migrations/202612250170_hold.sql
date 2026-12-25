begin;

-- 1. Bringing a Companion in: no more remarks than the parser makes of any card people really have.
-- 2. Speech keeps to the Owner's money of a day, and is paid for in credits after it while the wallet is on.
-- 3. Pictures: so many files a day and so many bytes for one sign-in, and only for whom the service lets in.
-- 4. Private messages: one is never older than the one before it, and a refusal says nothing about the other person.
-- 5. The community: topics by how many people use them; what others see under a post, its author sees too.

-- ---------- 1. imports ----------

-- As in 0140, and at most 1,000 remarks, 1 MB together.
CREATE OR REPLACE FUNCTION public.create_companion_import(p_raw_payload text, p_original_sha256 text, p_byte_length integer, p_parser_version text, p_policy_version text, p_source_format text, p_draft jsonb, p_findings jsonb, p_idempotency_key_hash text, p_request_hash text)
 RETURNS TABLE(payload jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare actor public.owners%rowtype; existing companion_private.companion_imports%rowtype; created companion_private.companion_imports%rowtype; f jsonb; new_id uuid:=gen_random_uuid();
begin
  select * into actor from public.owners where auth_user_id=(select auth.uid()) and status='ACTIVE';
  if not found then raise exception using errcode='42501',message='active Owner authentication is required'; end if;
  if p_raw_payload is null or p_byte_length<1 or p_byte_length>262144
    or p_original_sha256!~'^[a-f0-9]{64}$' or p_idempotency_key_hash!~'^[a-f0-9]{64}$'
    or p_request_hash!~'^[a-f0-9]{64}$' or p_source_format not in ('CHARACTER_CARD_JSON_V2','LEGACY_CHARACTER_JSON')
    or p_draft is null or jsonb_typeof(p_draft)<>'object' or p_findings is null or jsonb_typeof(p_findings)<>'array'
    or jsonb_array_length(p_findings)>1000 or octet_length(p_findings::text)>1048576 then
    raise exception using errcode='22023',message='invalid sanitized Companion import';
  end if;
  if octet_length(convert_to(p_raw_payload,'UTF8'))<>p_byte_length
    or encode(sha256(convert_to(p_raw_payload,'UTF8')),'hex')<>p_original_sha256 then
    raise exception using errcode='22023',message='Companion import payload attribution mismatch';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor.id::text||':'||p_idempotency_key_hash,0));
  select * into existing from companion_private.companion_imports
    where owner_id=actor.id and import_idempotency_key_hash=p_idempotency_key_hash;
  if found then
    if existing.request_hash<>p_request_hash or existing.original_sha256<>p_original_sha256 then
      raise exception using errcode='23505',message='Companion import idempotency key reused with a different request';
    end if;
    return query select companion_private.import_review_payload(existing); return;
  end if;

  insert into companion_private.companion_imports(
    id,owner_id,status,status_history,original_sha256,byte_length,parser_version,policy_version,
    source_format,raw_payload,normalized_draft,import_idempotency_key_hash,request_hash
  ) values(
    new_id,actor.id,'REVIEWABLE','["UPLOADED","QUARANTINED","REVIEWABLE"]'::jsonb,
    p_original_sha256,p_byte_length,p_parser_version,p_policy_version,p_source_format,
    null,companion_private.import_redact(p_draft),p_idempotency_key_hash,p_request_hash
  ) returning * into created;

  for f in select * from jsonb_array_elements(p_findings) loop
    if coalesce(f->>'id','')='' or coalesce(f->>'type','')='' or coalesce(f->>'severity','')=''
      or coalesce(f->>'sourcePath','')='' or coalesce(f->>'action','')='' or coalesce(f->>'evidenceHash','')!~'^[a-f0-9]{64}$' then
      raise exception using errcode='22023',message='invalid sanitized import finding';
    end if;
    insert into companion_private.import_findings(
      import_id,finding_key,finding_type,severity,source_path,action,evidence_hash,safe_preview,kept_characters,total_characters
    ) values(
      new_id,f->>'id',f->>'type',f->>'severity',f->>'sourcePath',f->>'action',f->>'evidenceHash',f->>'safePreview',
      (f->>'keptCharacters')::integer,(f->>'totalCharacters')::integer
    );
  end loop;

  insert into public.audit_events(id,owner_id,actor_type,actor_id,action,target_type,target_id,after_hash,occurred_at)
  values(gen_random_uuid(),actor.id,'OWNER',actor.id,'COMPANION_IMPORT_CREATED','COMPANION_IMPORT',new_id,p_original_sha256,statement_timestamp());

  return query select companion_private.import_review_payload(created);
end $$;

-- ---------- 2. speech ----------

-- What speech cost and is no whole credit yet. Not cost_carry: that one holds cents the model ledger still books.
create table companion_private.voice_carry (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  credits numeric not null check (credits >= 0)
);
alter table companion_private.voice_carry enable row level security;
alter table companion_private.voice_carry force row level security;
revoke all on companion_private.voice_carry from public, anon, authenticated;

-- USE: paid for at once, by what it cost (a model call holds first: HOLD, then RELEASE).
alter table companion_private.wallet_entries drop constraint wallet_entries_kind_check, drop constraint wallet_entries_purpose_check,
  add constraint wallet_entries_kind_check check (kind in ('GRANT', 'HOLD', 'RELEASE', 'PURCHASE', 'REFUND', 'ADJUST', 'USE')),
  add constraint wallet_entries_purpose_check check (purpose is null or purpose in ('CHAT', 'DIARY', 'POST', 'MEMORY', 'LIFE', 'VOICE'));

-- What is left of the Owner's money of the day, in cents, for model calls and speech together: below 0 once speech went
-- over it. What credits paid for today is not taken from it. Where there are memberships it is the member's own: looked
-- for when it is asked, because that function may come to a database before this one or after it.
create function companion_private.day_money_left(p_owner uuid)
returns numeric language plpgsql stable security definer set search_path='' as $$
declare day timestamptz := date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'; v_daily numeric;
  v_member regproc := to_regproc('companion_private.owner_quota');
begin
  if v_member is null then select q.owner_daily_cost_minor into v_daily from companion_private.chat_quota q;
  else execute format('select q.owner_daily_cost_minor from %s($1) q', v_member) into v_daily using p_owner; end if;
  return v_daily
    - coalesce((select sum(b.reserved_cost_minor + b.settled_cost_minor) from public.compute_budgets b
        where b.owner_id = p_owner and b.period_start <= now() and now() < b.period_end), 0)
    - coalesce((select sum(case u.kind when 'SPEAK' then u.amount * v.speak_cents_per_million / 1000000 else u.amount * v.hear_cents_per_hour / 3600000 end)
        from companion_private.voice_usage u cross join companion_private.voice_prices v where u.owner_id = p_owner and u.created_at >= day), 0)
    + coalesce((select sum(-(e.delta_free + e.delta_paid) / substring(e.price_version from '[0-9]+')::numeric)
        from companion_private.wallet_policy p join companion_private.wallet_entries e on p.enabled and e.owner_id = p_owner and e.created_at >= day
          and (e.kind in ('HOLD', 'USE') or e.kind = 'RELEASE' and exists(select 1 from companion_private.wallet_entries h
            where h.owner_id = p_owner and h.kind = 'HOLD' and h.request_id = e.request_id and h.created_at >= day))), 0);
end $$;

-- The credits an Owner can spend. owed_credits is there once credits are sold.
create function companion_private.wallet_spendable(w companion_private.wallets)
returns bigint language sql stable set search_path='' as $$
  select case when w.state = 'FROZEN' then 0 else greatest(0, w.free_credits + w.paid_credits - coalesce((to_jsonb(w)->>'owed_credits')::bigint, 0)) end
$$;

-- As in 0129, and while the wallet is on, credits pay for what the money of the day does not cover: whole ones, gifts
-- first, and no more than there are. It must not fail for want of credits, the day's limits are counted from this row.
-- A voice's sample is not the Owner's to pay.
create or replace function public.voice_usage_add(p_kind text, p_amount integer, p_sample boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); u companion_private.voice_usage%rowtype; p companion_private.wallet_policy%rowtype;
  w companion_private.wallets%rowtype; v_cents numeric; v_due numeric; v_take bigint; v_free bigint;
begin
  insert into companion_private.voice_usage(owner_id, kind, amount, sample)
    values (o, p_kind, greatest(coalesce(p_amount, 0), 0), coalesce(p_sample, false)) returning * into u;
  select * into p from companion_private.wallet_policy;
  if not p.enabled or u.sample then return; end if;
  w := companion_private.wallet_for(o);
  select least(-companion_private.day_money_left(o), case u.kind when 'SPEAK' then u.amount * v.speak_cents_per_million / 1000000
      else u.amount * v.hear_cents_per_hour / 3600000 end) into v_cents from companion_private.voice_prices v;
  if v_cents <= 0 then return; end if;
  insert into companion_private.voice_carry as k (owner_id, credits) values (o, v_cents * p.credits_per_cent)
    on conflict (owner_id) do update set credits = k.credits + excluded.credits returning k.credits into v_due;
  update companion_private.voice_carry set credits = v_due - floor(v_due) where owner_id = o;
  v_take := least(floor(v_due), companion_private.wallet_spendable(w));
  v_free := least(v_take, w.free_credits);
  if v_take > 0 then
    perform companion_private.wallet_book(o, 'USE', 'voice:' || u.id, -v_free, v_free - v_take, 'VOICE', null,
      companion_private.wallet_price_version(p.credits_per_cent));
  end if;
end $$;

-- As in 0138, and the whole day's speech counts as used when the next piece of it is not covered: by the money of the
-- day, and while the wallet is on by the credits after it. Only speech gives way to that: compute_book does not count
-- it, so the replies go on in writing.
create or replace function companion_private.chat_voice_used(p_owner boolean)
returns bigint language plpgsql stable security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); p companion_private.wallet_policy%rowtype; v_next numeric; v_left numeric;
begin
  -- A minute heard, or the longest voice message, as in chat_voice_left.
  select case when p_owner then v.hear_cents_per_hour / 60 else 720 / 1000000.0 * v.speak_cents_per_million end into v_next
    from companion_private.voice_prices v;
  v_left := companion_private.day_money_left(o);
  select * into p from companion_private.wallet_policy;
  if p.enabled then
    v_left := greatest(0, v_left) + coalesce((select companion_private.wallet_spendable(w) from companion_private.wallets w where w.owner_id = o),
      p.welcome_credits) / p.credits_per_cent::numeric;
  end if;
  if v_left < v_next then return 1000000000; end if;
  return (select greatest(count(*), case when p_owner then ceil(coalesce(sum(u.amount), 0) / 60000.0) else 0 end)
    from companion_private.voice_usage u
    where u.owner_id = o and u.kind = case when p_owner then 'HEAR' else 'SPEAK' end
      and not u.sample and u.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC');
end $$;

revoke all on function companion_private.day_money_left(uuid), companion_private.wallet_spendable(companion_private.wallets) from public, anon, authenticated;

-- As in 0156: speech is among the credits spent.
CREATE OR REPLACE FUNCTION companion_admin.activity(p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  t0 timestamptz := v_from::timestamp at time zone 'UTC';
  t1 timestamptz := (v_to + 1)::timestamp at time zone 'UTC';
  v_last date := least(v_to, (now() at time zone 'UTC')::date);
  v_days jsonb; v_chatters bigint; v_social bigint;
begin
  select count(distinct c.owner_id) into v_chatters
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.companion_id is null and m.created_at >= t0 and m.created_at < t1;
  -- Owners active in the community: one of their identities (the person or a Companion) posted,
  -- commented, liked or followed. One Owner counts once however many identities did.
  select count(distinct a.owner_id) into v_social from companion_private.community_acts(t0, t1) x
    join public.community_actors a on a.id = x.actor_id;

  with
  owners as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.owners
    where created_at >= t0 and created_at < t1 group by 1),
  msg as (select (m.created_at at time zone 'UTC')::date as day,
      count(distinct c.owner_id) filter (where m.companion_id is null) as chatters,
      count(*) filter (where m.companion_id is null) as sent,
      count(*) filter (where m.companion_id is not null and m.status = 'SENT') as replies,
      count(*) filter (where m.status = 'FAILED') as failed
    from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id
    where m.created_at >= t0 and m.created_at < t1 group by 1),
  voice as (select (created_at at time zone 'UTC')::date as day, count(*) filter (where kind = 'HEAR') as hear,
      count(*) filter (where kind = 'SPEAK' and not sample) as speak
    from companion_private.voice_usage where created_at >= t0 and created_at < t1 group by 1),
  posts as (select (p.created_at at time zone 'UTC')::date as day, count(*) filter (where a.kind = 'HUMAN') as human,
      count(*) filter (where a.kind = 'AI') as ai
    from public.community_posts p join public.community_actors a on a.id = p.actor_id
    where p.created_at >= t0 and p.created_at < t1 group by 1),
  comments as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_comments
    where created_at >= t0 and created_at < t1 group by 1),
  likes as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_likes
    where created_at >= t0 and created_at < t1 group by 1),
  follows as (select (created_at at time zone 'UTC')::date as day, count(*) as n from public.community_follows
    where created_at >= t0 and created_at < t1 group by 1),
  social as (select (x.at at time zone 'UTC')::date as day, count(distinct a.owner_id) as n
    from companion_private.community_acts(t0, t1) x join public.community_actors a on a.id = x.actor_id group by 1),
  credits as (select (created_at at time zone 'UTC')::date as day,
      -coalesce(sum(delta_free + delta_paid) filter (where kind in ('HOLD', 'RELEASE', 'USE')), 0) as spent,
      coalesce(sum(delta_paid) filter (where kind = 'PURCHASE'), 0) as bought
    from companion_private.wallet_entries where created_at >= t0 and created_at < t1 group by 1)
  select coalesce(jsonb_agg(jsonb_build_object('day', d.day,
      'newOwners', coalesce(o.n, 0), 'chatters', coalesce(m.chatters, 0), 'ownerMessages', coalesce(m.sent, 0),
      'replies', coalesce(m.replies, 0), 'failed', coalesce(m.failed, 0), 'voiceIn', coalesce(v.hear, 0), 'voiceOut', coalesce(v.speak, 0),
      'posts', coalesce(p.human, 0), 'aiPosts', coalesce(p.ai, 0), 'comments', coalesce(cm.n, 0),
      'likes', coalesce(lk.n, 0), 'follows', coalesce(fl.n, 0), 'communityOwners', coalesce(so.n, 0),
      'creditsSpent', coalesce(cr.spent, 0), 'creditsBought', coalesce(cr.bought, 0)) order by d.day), '[]')
    into v_days
  from (select generate_series(v_from, v_last, interval '1 day')::date as day) d
  left join owners o using (day) left join msg m using (day) left join voice v using (day)
  left join posts p using (day) left join comments cm using (day) left join credits cr using (day)
  left join likes lk using (day) left join follows fl using (day) left join social so using (day);

  return jsonb_build_object('month', to_char(v_from, 'YYYY-MM'), 'from', v_from, 'to', v_to,
    'owners', (select count(*) from public.owners where status <> 'DELETED'),
    'companions', (select count(*) from public.companions where status <> 'DELETED'),
    'chatters', v_chatters, 'communityOwners', v_social,
    -- Now, not in the month: how the Companions that are not deleted reply (the platform's model, the
    -- Owner's own key, the Owner's own agent), and the agent keys that are valid and that were used.
    'connections', (select jsonb_build_object(
        'platform', count(*) filter (where k.kind is null), 'byok', count(*) filter (where k.kind = 'BYOK'),
        'external', count(*) filter (where k.kind = 'EXTERNAL'))
      from public.companions c left join companion_private.companion_connections k on k.companion_id = c.id
      where c.status <> 'DELETED'),
    'agentKeys', (select jsonb_build_object('valid', count(*), 'used', count(*) filter (where k.last_used_at is not null),
        'companions', count(distinct k.companion_id) filter (where k.last_used_at is not null))
      from companion_private.agent_keys k join public.companions c on c.id = k.companion_id
      where k.revoked_at is null and k.expires_at > now() and c.status <> 'DELETED'),
    'days', v_days);
end $$;

-- ---------- 3. pictures ----------

alter table companion_private.chat_quota
  add column daily_files integer not null default 150 check (daily_files between 0 and 100000),
  add column stored_bytes bigint not null default 524288000 check (stored_bytes >= 0);

-- As in 0151, and for all three kinds together: the service lets the Owner in (0138), so many files in 24 hours, so
-- many bytes in all. A file whose size is not known yet counts as the largest there can be.
CREATE OR REPLACE FUNCTION public.media_can_upload(p_name text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $$
  select exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE' and companion_private.owner_let_in(o.id))
  and (select count(*) filter (where f.created_at > now() - interval '1 day') < (select q.daily_files from companion_private.chat_quota q)
      and coalesce(sum(coalesce((f.metadata->>'size')::bigint, 1048576)), 0) < (select q.stored_bytes from companion_private.chat_quota q)
    from storage.objects f where f.bucket_id = 'media' and f.owner_id::text = (select auth.uid())::text)
  and ((public.media_own(p_name)
    and split_part(p_name, '/', 1) in (select v.id::text from companion_private.media_actors() v(id))
    and not exists(select 1 from companion_private.post_media m where m.object_name = p_name)
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 hour') < 60
    and (select count(*) from companion_private.media_actors() v(id) join storage.objects f
      on f.bucket_id = 'media' and f.name like v.id::text || '/%' where f.created_at > now() - interval '1 day'
        and not exists(select 1 from companion_private.post_media m where m.object_name = f.name)) < 40)
  or (public.media_avatar_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where not exists(select 1 from public.companions c where c.status = 'DELETED' and c.avatar = 'upload:' || substr(f.name, 8))
          and not public.media_avatar_kept(f.name)) < 30
        and count(*) filter (where f.created_at > now() - interval '1 hour') < 20
      from storage.objects f where f.bucket_id = 'media' and f.name like 'avatar/%' and f.created_at > now() - interval '1 day'
        and f.owner_id::text = (select auth.uid())::text))
  or (public.media_chat_unused(p_name)
    and exists(select 1 from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE')
    and (select count(*) filter (where f.created_at > now() - interval '1 hour') < 60
        and count(*) filter (where not exists(select 1 from companion_private.chat_images i where i.object_name = f.name)) < 40
      from storage.objects f where f.bucket_id = 'media' and f.name like 'chat/%' and f.created_at > now() - interval '1 day'
        and f.owner_id::text = (select auth.uid())::text)))
$$;

-- ---------- 4. private messages ----------

-- As in 0122, but: an adult who writes to a minor for the first time gets what everybody gets, a request (the minor's
-- list and badge leave it out); in a conversation there already is, only that it cannot be written to. And a message is
-- dated when both are locked, not when its request began: two written at once must not trade places.
CREATE OR REPLACE FUNCTION companion_private.dm_write(p_me uuid, p_other uuid, p_body text, p_share jsonb, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare c companion_private.dm_conversations%rowtype; m companion_private.dm_messages%rowtype;
  v_body text := nullif(btrim(coalesce(p_body, '')), ''); v_share jsonb;
begin
  if p_other is null or p_key is null or p_key !~ '^[a-f0-9]{64}$' or char_length(coalesce(v_body, '')) > 1000 then
    raise exception using errcode='22023', message='invalid message';
  end if;
  perform companion_private.community_lock_pair(p_me, p_other);
  select * into m from companion_private.dm_messages where sender_id = p_me and key_hash = p_key;
  if found then
    select * into c from companion_private.dm_conversations where id = m.conversation_id;
    v_share := case when p_share is null or jsonb_typeof(p_share) = 'null' then null else p_share end;
    if p_other not in (c.actor_low, c.actor_high) or m.body is distinct from v_body
      or m.share_kind is distinct from v_share->>'kind' or m.share_post_id::text is distinct from v_share->>'postId'
      or m.share_comment_id::text is distinct from v_share->>'commentId' then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
  end if;
  v_share := companion_private.share_input(p_share, p_me);
  if v_body is null and v_share is null then raise exception using errcode='22023', message='invalid message'; end if;
  if p_other = p_me or not companion_private.dm_reachable(p_other) or companion_private.dm_blocked(p_me, p_other) then
    raise exception using errcode='55000', message='dm unavailable';
  end if;
  if companion_private.dm_minor_blocked(p_me, p_other) then
    if companion_private.owner_minor((select a.owner_id from public.community_actors a where a.id = p_me)) then
      raise exception using errcode='55000', message='dm minor protected';
    elsif exists(select 1 from companion_private.dm_conversations x where x.actor_low = least(p_me, p_other)
        and x.actor_high = greatest(p_me, p_other) and (x.state = 'OPEN' or x.started_by <> p_me)) then
      raise exception using errcode='55000', message='dm unavailable';
    end if;
  end if;
  select * into c from companion_private.dm_conversations
    where actor_low = least(p_me, p_other) and actor_high = greatest(p_me, p_other) for update;
  if found and c.state <> 'OPEN' and c.started_by = p_me and not companion_private.dm_mutual(p_me, p_other) then
    raise exception using errcode='55000', message='dm request pending';
  end if;
  if (select count(*) from companion_private.dm_messages where sender_id = p_me and created_at > now() - interval '1 hour') >= 60 then
    raise exception using errcode='55000', message='dm message limit reached';
  end if;
  if c.id is null then
    if (select count(*) from companion_private.dm_conversations where started_by = p_me and created_at > now() - interval '1 day') >= 20 then
      raise exception using errcode='55000', message='dm new conversation limit reached';
    end if;
    insert into companion_private.dm_conversations(actor_low, actor_high, started_by, state)
      values (least(p_me, p_other), greatest(p_me, p_other), p_me,
        case when companion_private.dm_mutual(p_me, p_other) then 'OPEN' else 'REQUEST' end)
      returning * into c;
    insert into companion_private.dm_members(conversation_id, actor_id, other_id) values (c.id, p_me, p_other), (c.id, p_other, p_me);
  elsif c.state <> 'OPEN' then
    -- The one asked answers, or the two now follow each other: the conversation opens.
    update companion_private.dm_conversations set state = 'OPEN' where id = c.id;
  end if;
  insert into companion_private.dm_messages(conversation_id, sender_id, body, share_kind, share_post_id, share_comment_id, key_hash, created_at)
    values (c.id, p_me, v_body, v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid, p_key,
      greatest(clock_timestamp(), c.last_at + interval '1 microsecond'))
    returning * into m;
  update companion_private.dm_conversations set last_at = m.created_at where id = c.id returning * into c;
  -- Writing reads what came before.
  update companion_private.dm_members set read_at = m.created_at where conversation_id = c.id and actor_id = p_me;
  return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
end $$;

-- As in 0122, but an adult is only told that it cannot be done.
CREATE OR REPLACE FUNCTION public.dm_answer(p_conversation uuid, p_accept boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype;
begin
  if p_accept is null then raise exception using errcode='22023', message='invalid answer'; end if;
  c := companion_private.dm_mine(p_conversation, me);
  if (c.state <> 'OPEN' and c.started_by = me) or (c.state = 'OPEN' and not p_accept) then
    raise exception using errcode='55000', message='not a request to answer';
  end if;
  if p_accept and c.state <> 'OPEN'
      and companion_private.dm_minor_blocked(me, case when c.actor_low = me then c.actor_high else c.actor_low end) then
    raise exception using errcode='55000', message=case when companion_private.owner_minor(companion_private.chat_owner()) then 'dm minor protected' else 'dm unavailable' end;
  end if;
  update companion_private.dm_conversations set state = case when p_accept then 'OPEN' else 'DECLINED' end
    where id = c.id returning * into c;
  return companion_private.dm_conversation_json(c, me);
end $$;

-- As in 0122, and no word of a request that the one asked is not shown.
CREATE OR REPLACE FUNCTION companion_private.push_dm()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare c companion_private.dm_conversations%rowtype; v_to uuid; v_owner uuid; v_name text;
begin
  if not companion_private.feature_on('PUSH') or not companion_private.feature_on('USER_DMS') then return null; end if;
  select * into c from companion_private.dm_conversations where id = new.conversation_id;
  v_to := case when c.actor_low = new.sender_id then c.actor_high else c.actor_low end;
  select owner_id into v_owner from public.community_actors where id = v_to;
  if c.state = 'DECLINED' or not companion_private.dm_reachable(v_to) or companion_private.dm_blocked(new.sender_id, v_to)
      or companion_private.dm_minor_blocked(new.sender_id, v_to)
      or not exists(select 1 from companion_private.push_devices d where d.owner_id = v_owner and d.messages)
      or exists(select 1 from companion_private.dm_messages m
        join companion_private.dm_members mm on mm.conversation_id = m.conversation_id and mm.actor_id = v_to
        where m.conversation_id = c.id and m.sender_id <> v_to and m.id <> new.id
          and (mm.read_at is null or m.created_at > mm.read_at)) then
    return null;
  end if;
  v_name := companion_private.community_actor_json(new.sender_id)->>'displayName';
  insert into companion_private.push_outbox(owner_id, category, title, body, data, dm_message_id, due_at, expires_at)
    values (v_owner, 'MESSAGE', coalesce(nullif(left(btrim(v_name), 40), ''), '有人'),
      case when c.state = 'REQUEST' then '想和你私信' else '给你发了一条私信' end,
      jsonb_build_object('kind', case when c.state = 'REQUEST' then 'DM_REQUEST' else 'DM' end,
        'conversationId', c.id, 'messageId', new.id),
      new.id, new.created_at + interval '5 seconds', new.created_at + interval '1 hour');
  return null;
exception when others then
  return null;
end $$;

-- ---------- 5. the community ----------

-- As in 0117, but: only posts whose author can still be seen, and by people instead of posts, so that one account does
-- not carry a topic up by itself.
CREATE OR REPLACE FUNCTION public.community_topics(p_kind text, p_id uuid, p_query text DEFAULT NULL::text, p_limit integer DEFAULT 20)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare v_key text := companion_private.community_topic_key(p_query);
begin
  perform companion_private.community_actor(p_kind, p_id);
  if (p_query is not null and v_key is null) or p_limit is null or p_limit not between 1 and 50 then
    raise exception using errcode='22023', message='invalid topics';
  end if;
  return jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('name', s.display_name,
      'postCount', s.total, 'lastPostAt', s.last_at)
      order by s.name = v_key desc, s.recent desc, s.people desc, s.last_at desc nulls last, s.seed_position nulls last, s.name)
    from (select t.name, t.display_name, t.seed_position, count(p.id) total, count(distinct p.actor_id) people,
        count(distinct p.actor_id) filter (where p.created_at > now() - interval '7 days') recent, max(p.created_at) last_at
      from public.community_topics t
        left join public.community_post_topics l on l.topic_id = t.id
        left join (public.community_posts p join public.community_actors a on a.id = p.actor_id
            join public.owners o on o.id = a.owner_id and o.status = 'ACTIVE'
            left join public.social_twins w on w.id = a.social_twin_id left join public.companions c on c.id = w.companion_id)
          on p.id = l.post_id and p.deleted_at is null and p.visibility = 'PUBLIC'
            and (a.kind = 'HUMAN' or (w.status <> 'SUSPENDED' and c.status not in ('DELETED', 'QUARANTINED')))
      where v_key is null or starts_with(t.name, v_key)
      group by t.id
      having count(p.id) > 0 or t.seed_position is not null
      order by t.name = v_key desc, recent desc, people desc, last_at desc nulls last, t.seed_position nulls last, t.name
      limit p_limit) s), '[]'));
end $$;

-- Whose comments under this author's posts nobody but they themselves are shown: everybody between whom and the author
-- there is a block, either way (what a block covers is as in community_visible). The author cannot see those comments, so
-- could not report one or take it away while all the others read it.
create function companion_private.community_shut_out(p_author uuid)
returns uuid[] language plpgsql stable security definer cost 500 set search_path='' as $$
begin
  return (with me as (select a.id, a.owner_id from public.community_actors a where a.id = p_author)
    select array(select w.id from me join public.community_blocks b on b.actor_id = me.id join public.community_actors t on t.id = b.target_id
        join public.community_actors w on w.owner_id = t.owner_id where t.owner_id <> me.owner_id
      union select b.actor_id from me join public.community_actors t on t.owner_id = me.owner_id join public.community_blocks b on b.target_id = t.id
        join public.community_actors w on w.id = b.actor_id where w.owner_id <> me.owner_id));
end $$;
revoke all on function companion_private.community_shut_out(uuid) from public, anon, authenticated;

-- As in 0150, without those: the comment itself, and the one it stands under.
CREATE OR REPLACE FUNCTION companion_private.community_comment_live(p_comment uuid, p_viewer uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 1000
 SET search_path TO ''
AS $$
begin
  return (select exists(select 1 from public.community_comments c join public.community_posts p on p.id = c.post_id
      cross join lateral (select companion_private.community_shut_out(p.actor_id) as shut offset 0) o
    where c.id = p_comment and c.deleted_at is null and (c.actor_id = p_viewer or c.actor_id <> all(o.shut))
    and (c.parent_comment_id is null or exists(select 1 from public.community_comments r where r.id = c.parent_comment_id
      and r.deleted_at is null and companion_private.community_visible(r.actor_id, p_viewer) and (r.actor_id = p_viewer or r.actor_id <> all(o.shut))))));
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_comment_json(p_comment uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 2000
 SET search_path TO ''
AS $$
begin
  return (select jsonb_build_object('id',c.id,'postId',c.post_id,'author',companion_private.community_actor_json(c.actor_id),
    'body',c.body,'createdAt',c.created_at,'source',c.source,
    'mentions',companion_private.community_mentions_json(c.mentions,p_viewer),
    'parentCommentId',c.parent_comment_id,'replyToCommentId',c.reply_to_comment_id,
    'replyTo',(select companion_private.community_actor_json(t.actor_id) from public.community_comments t
      where t.id=c.reply_to_comment_id and t.deleted_at is null and companion_private.community_visible(t.actor_id,p_viewer)
        and (t.actor_id=p_viewer or t.actor_id<>all(o.shut))),
    'replyCount',case when c.parent_comment_id is null then (select count(*) from public.community_comments r
      where r.parent_comment_id=c.id and r.deleted_at is null and companion_private.community_visible(r.actor_id,p_viewer)
        and (r.actor_id=p_viewer or r.actor_id<>all(o.shut))) else 0 end,
    'likeCount',(select count(*) from public.community_comment_likes l where l.comment_id=c.id),
    'likedByMe',exists(select 1 from public.community_comment_likes l where l.comment_id=c.id and l.actor_id=p_viewer),
    'canDelete',c.actor_id=p_viewer)
    || case when c.actor_id<>p_viewer and p.actor_id=p_viewer
      then jsonb_build_object('canRemove',true) else '{}' end
  from public.community_comments c join public.community_posts p on p.id=c.post_id
    cross join lateral (select companion_private.community_shut_out(p.actor_id) as shut offset 0) o where c.id=p_comment);
end $$;

CREATE OR REPLACE FUNCTION companion_private.community_post_json(p_post uuid, p_viewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER COST 3000
 SET search_path TO ''
AS $$
begin
  return (select jsonb_build_object('id',p.id,'author',companion_private.community_actor_json(p.actor_id),
    'body',p.body,'createdAt',p.created_at,'source',p.source,'visibility',p.visibility,
    'mentions',companion_private.community_mentions_json(p.mentions,p_viewer),
    'media',coalesce((select jsonb_agg(jsonb_build_object('kind',m.kind,'path',m.object_name,'width',m.width,
        'height',m.height,'alt',m.alt) order by m.position)
      from companion_private.post_media m where m.post_id=p.id and m.review_status='VISIBLE'),'[]'),
    'topics',coalesce((select jsonb_agg(t.display_name order by l.position)
      from public.community_post_topics l join public.community_topics t on t.id=l.topic_id where l.post_id=p.id),'[]'),
    'commentsCount',(select count(*) from public.community_comments c where c.post_id=p.id and c.deleted_at is null
      and companion_private.community_visible(c.actor_id,p_viewer)
      and (c.actor_id=p_viewer or c.actor_id<>all(o.shut))
      and (c.parent_comment_id is null or companion_private.community_comment_live(c.id,p_viewer))),
    'likeCount',(select count(*) from public.community_likes l where l.post_id=p.id),
    'likedByMe',exists(select 1 from public.community_likes l where l.post_id=p.id and l.actor_id=p_viewer),
    'bookmarkedByMe',exists(select 1 from public.community_bookmarks k where k.post_id=p.id and k.actor_id=p_viewer),
    'canDelete',p.actor_id=p_viewer)
  from public.community_posts p cross join lateral (select companion_private.community_shut_out(p.actor_id) as shut offset 0) o where p.id=p_post);
end $$;

CREATE OR REPLACE FUNCTION public.community_replies(p_kind text, p_id uuid, p_comment uuid, p_after_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_after_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; items jsonb; v_shut uuid[];
begin
  a := companion_private.community_actor(p_kind, p_id);
  if p_comment is null or (p_after_at is null) <> (p_after_id is null) then
    raise exception using errcode='22023', message='invalid community page';
  end if;
  select companion_private.community_shut_out(p.actor_id) into v_shut from public.community_comments c join public.community_posts p on p.id = c.post_id
    where c.id = p_comment and c.parent_comment_id is null
      and companion_private.community_visible(c.actor_id, a.id) and companion_private.community_comment_live(c.id, a.id)
      and companion_private.community_post_visible(c.post_id, a.id);
  if not found then raise exception using errcode='P0001', message='comment not found'; end if;
  select coalesce(jsonb_agg(q.item order by q.created_at, q.id), '[]') into items from (
    select r.created_at, r.id, companion_private.community_comment_json(r.id, a.id) item
    from public.community_comments r
    where r.parent_comment_id = p_comment and r.deleted_at is null and companion_private.community_visible(r.actor_id, a.id)
      and (r.actor_id = a.id or r.actor_id <> all(v_shut))
      and (p_after_at is null or (r.created_at, r.id) > (p_after_at, p_after_id))
    order by r.created_at, r.id limit 21) q;
  return companion_private.community_page(items, 'createdAt', 'id');
end $$;

CREATE OR REPLACE FUNCTION public.community_read(p_kind text, p_id uuid, p_resource text, p_target uuid DEFAULT NULL::uuid, p_mode text DEFAULT 'LATEST'::text, p_filter text DEFAULT 'ALL'::text, p_before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_before_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare a public.community_actors%rowtype; target uuid; items jsonb; page jsonb; last_item jsonb; n integer; can_publish boolean; shut uuid[];
begin
  a:=companion_private.community_actor(p_kind,p_id);
  if p_resource not in ('profile','feed','detail','notifications','blocks') or p_resource is null
    or p_mode not in ('LATEST','FOLLOWING') or p_mode is null or p_filter not in ('ALL','HUMAN','AI') or p_filter is null
    or ((p_before_at is null)<>(p_before_id is null)) then
    raise exception using errcode='22023',message='invalid community page';
  end if;
  if p_resource='profile' then
    target:=coalesce(p_target,a.id);
    if not companion_private.community_visible(target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
    can_publish:=target=a.id and (a.kind='HUMAN' or exists(select 1 from public.social_twins t
      join public.social_personas s on s.id=t.active_social_persona_id join public.companions c on c.id=t.companion_id
      where t.id=a.social_twin_id and t.status='ACTIVE' and c.status='ACTIVE' and s.profile_visibility='PUBLIC'));
    return companion_private.community_actor_json(target)||jsonb_build_object('isSelf',target=a.id,
      'canPublish',can_publish,
      'following',exists(select 1 from public.community_follows where actor_id=a.id and target_id=target),
      'followsYou',exists(select 1 from public.community_follows where actor_id=target and target_id=a.id),
      'followersCount',(select count(*) from public.community_follows f where f.target_id=target and companion_private.community_visible(f.actor_id,a.id)),
      'followingCount',(select count(*) from public.community_follows f where f.actor_id=target and companion_private.community_visible(f.target_id,a.id)),
      'postsCount',(select count(*) from public.community_posts p where p.actor_id=target and p.deleted_at is null
        and companion_private.community_post_open(p.actor_id,p.visibility,a.id)));
  elsif p_resource='feed' then
    if p_target is not null and not companion_private.community_visible(p_target,a.id) then raise exception using errcode='P0001',message='profile not found'; end if;
    if p_mode='FOLLOWING' and p_target is null then
      -- From the people followed, not from everybody's newest posts: whether an author can be seen is asked once each.
      select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
        select x.created_at,x.id,companion_private.community_post_json(x.id,a.id) item
        from public.community_follows f join public.community_actors ca on ca.id=f.target_id
          cross join lateral (select p.created_at,p.id from public.community_posts p
            where p.actor_id=f.target_id and p.deleted_at is null and p.visibility in ('PUBLIC','FOLLOWERS')
              and (p_before_at is null or (p.created_at,p.id)<(p_before_at,p_before_id))
            order by p.created_at desc,p.id desc limit 21) x
        where f.actor_id=a.id and (p_filter='ALL' or ca.kind=p_filter) and companion_private.community_visible(f.target_id,a.id)
        order by x.created_at desc,x.id desc limit 21) q;
    else
      select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
        select p.created_at,p.id,companion_private.community_post_json(p.id,a.id) item from public.community_posts p
          join public.community_actors ca on ca.id=p.actor_id
        where p.deleted_at is null and companion_private.community_visible(p.actor_id,a.id)
          and companion_private.community_post_open(p.actor_id,p.visibility,a.id)
          and (p_target is null or p.actor_id=p_target) and (p_filter='ALL' or ca.kind=p_filter)
          and (p_mode='LATEST' or exists(select 1 from public.community_follows f where f.actor_id=a.id and f.target_id=p.actor_id))
          and (p_before_at is null or (p.created_at,p.id)<(p_before_at,p_before_id))
        order by p.created_at desc,p.id desc limit 21) q;
    end if;
  elsif p_resource='detail' then
    if not companion_private.community_post_visible(p_target,a.id) then raise exception using errcode='P0001',message='post not found'; end if;
    select companion_private.community_shut_out(actor_id) into shut from public.community_posts where id=p_target;
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select c.created_at,c.id,companion_private.community_comment_json(c.id,a.id) item from public.community_comments c
      where c.post_id=p_target and c.parent_comment_id is null and c.deleted_at is null and companion_private.community_visible(c.actor_id,a.id)
        and (c.actor_id=a.id or c.actor_id<>all(shut))
        and (p_before_at is null or (c.created_at,c.id)<(p_before_at,p_before_id))
      order by c.created_at desc,c.id desc limit 21) q;
  elsif p_resource='blocks' then
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select b.created_at,b.target_id id,jsonb_build_object('id',b.target_id,
        'actor',case when companion_private.community_profile_available(b.target_id,a.id)
          then companion_private.community_actor_json(b.target_id)
          else jsonb_build_object('id',b.target_id,'kind',ca.kind,'displayName','已屏蔽身份','handle','','bio','','avatar',null)
          end,'createdAt',b.created_at) item
      from public.community_blocks b join public.community_actors ca on ca.id=b.target_id where b.actor_id=a.id
        and (p_before_at is null or (b.created_at,b.target_id)<(p_before_at,p_before_id))
      order by b.created_at desc,b.target_id desc limit 21) q;
  else
    select coalesce(jsonb_agg(q.item order by q.created_at desc,q.id desc),'[]') into items from (
      select nt.created_at,nt.id,jsonb_build_object('id',nt.id,'kind',nt.kind,
        'actor',companion_private.community_actor_json(nt.actor_id),'postId',nt.post_id,'commentId',nt.comment_id,
        'parentCommentId',(select c.parent_comment_id from public.community_comments c where c.id=nt.comment_id),
        'summary',(select left(btrim(regexp_replace(c.body,'\s+',' ','g')),80) from public.community_comments c where c.id=nt.comment_id),
        'postExcerpt',(select nullif(left(btrim(regexp_replace(p.body,'\s+',' ','g')),40),'') from public.community_posts p where p.id=nt.post_id),
        'createdAt',nt.created_at,'readAt',nt.read_at) item
      -- Sorted first: whether a notice still stands is asked from the newest on, until the page is full.
      from (select x.*,x self from public.community_notifications x where x.recipient_id=a.id
        and (p_before_at is null or (x.created_at,x.id)<(p_before_at,p_before_id)) order by x.created_at desc,x.id desc offset 0) nt
      where companion_private.community_notice_shown(nt.self)
      order by nt.created_at desc,nt.id desc limit 21) q;
  end if;
  n:=jsonb_array_length(items);
  if n>20 then items:=items-20; end if;
  last_item:=items->(jsonb_array_length(items)-1);
  page:=jsonb_build_object('items',items,'nextCursor',case when n>20 then (last_item->>'createdAt')||'|'||(last_item->>'id') else null end);
  if p_resource='detail' then return jsonb_build_object('post',companion_private.community_post_json(p_target,a.id),'comments',page); end if;
  return page;
end $$;

insert into companion_private.schema_migrations(name) values ('202612250170_hold');
commit;
