begin;

-- 私信, three decisions of the product owner after 0120:
--
-- 1. Telephone numbers and e-mail addresses are no longer masked in private messages. That is the
--    API server's scan (backend/src/chat/http.ts); nothing changes here for it.
--
-- 2. Minors (未成年人). The Owner's birth date, set once by the Owner (GET|PUT /v0/owner/birth-date);
--    a 主管 in the console can correct or clear it (logged as SET_BIRTH_DATE). Minor: under 18 by
--    the date in Asia/Shanghai. An unknown birth date counts as an adult for now (invite-only beta;
--    the App is to ask for it at sign-up).
--    If either of two people is a minor, only people who follow each other both ways may write to
--    each other: no request to or from a minor, a request already waiting can no longer be accepted
--    or answered ('dm minor protected', 403 DM_MINOR_PROTECTED), and it leaves the requests list and
--    the badge. When a follow goes later, the rules of 0120 for two people who do not follow each
--    other apply, and on top of them this one: nobody writes while one of the two is a minor.
--    The export carries birthDate; closing the account forgets it (like the city, 0115).
--
-- 3. A notification for a private message (on the push base of 0098). When a message reaches
--    someone (the first one of a request too), one row is queued for their phones that want
--    `messages`: the sender's name and "给你发了一条私信" (a request: "想和你私信"), never what was
--    written. Only while PUSH and USER_DMS are both on. At most one per conversation while the
--    recipient has unread messages there: a message that finds an earlier unread one of the other's
--    queues nothing (that one had its notification). Not sent when, by its time (5 seconds later),
--    the recipient has read it, declined the request, or one of the two blocked the other.

-- ---------- 2. the birth date ----------

create table companion_private.owner_birth_dates (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  birth_date date not null check (birth_date >= date '1900-01-01'),
  -- OWNER: the Owner set it; OPERATOR: a 主管 corrected it.
  set_by text not null check (set_by in ('OWNER', 'OPERATOR')),
  updated_at timestamptz not null default now()
);
alter table companion_private.owner_birth_dates enable row level security;
alter table companion_private.owner_birth_dates force row level security;
revoke all on companion_private.owner_birth_dates from public, anon, authenticated;

-- A closed account's birth date goes (the rest of the account is kept on file, 0083).
create function companion_private.owner_birth_date_forget()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from companion_private.owner_birth_dates where owner_id = new.id;
  return null;
end $$;
create trigger owners_birth_date_forget after update of status on public.owners
  for each row when (new.status = 'DELETED' and old.status <> 'DELETED') execute function companion_private.owner_birth_date_forget();

-- A date that can be someone's birth date: from 1900 to today in Asia/Shanghai.
create function companion_private.birth_date_valid(p_date date)
returns boolean language sql stable security definer set search_path='' as $$
  select p_date is not null and p_date >= date '1900-01-01' and p_date <= (now() at time zone 'Asia/Shanghai')::date
$$;

-- Under 18 today in Asia/Shanghai. Unknown: not a minor.
create function companion_private.owner_minor(p_owner uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select (b.birth_date + interval '18 years')::date > (now() at time zone 'Asia/Shanghai')::date
    from companion_private.owner_birth_dates b where b.owner_id = p_owner), false)
$$;

create function companion_private.owner_birth_date_json(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('birthDate', (select to_char(birth_date, 'YYYY-MM-DD') from companion_private.owner_birth_dates where owner_id = p_owner),
    'minor', companion_private.owner_minor(p_owner))
$$;

-- GET /v0/owner/birth-date: { birthDate: "YYYY-MM-DD" | null, minor }.
create function public.owner_birth_date_get()
returns jsonb language sql stable security definer set search_path='' as $$
  select companion_private.owner_birth_date_json(companion_private.chat_owner())
$$;

-- PUT /v0/owner/birth-date: once. The same date again changes nothing; another one is
-- 'birth date set' (55000): only a 主管 changes it then.
create function public.owner_birth_date_set(p_date date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); v_old date;
begin
  if not companion_private.birth_date_valid(p_date) then raise exception using errcode='22023', message='invalid birth date'; end if;
  perform 1 from public.owners where id = o for no key update;
  select birth_date into v_old from companion_private.owner_birth_dates where owner_id = o;
  if v_old is null then
    insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values (o, p_date, 'OWNER');
  elsif v_old <> p_date then
    raise exception using errcode='55000', message='birth date set';
  end if;
  return companion_private.owner_birth_date_json(o);
end $$;

-- The console (主管 only): corrects an Owner's birth date, or clears it (p_date null: the Owner
-- may set it again). Logged as SET_BIRTH_DATE with the dates before and after.
create function companion_admin.owner_birth_date_set(p_owner uuid, p_date date, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o public.owners%rowtype; v_old date;
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if p_date is not null and not companion_private.birth_date_valid(p_date) then
    raise exception using errcode='22023', message='invalid birth date';
  end if;
  select * into o from public.owners where id = p_owner for update;
  if not found then raise exception using errcode='P0001', message='owner not found'; end if;
  if o.status = 'DELETED' then raise exception using errcode='55000', message='owner is deleted'; end if;
  select birth_date into v_old from companion_private.owner_birth_dates where owner_id = o.id;
  if p_date is null then
    delete from companion_private.owner_birth_dates where owner_id = o.id;
  else
    insert into companion_private.owner_birth_dates(owner_id, birth_date, set_by) values (o.id, p_date, 'OPERATOR')
      on conflict (owner_id) do update set birth_date = excluded.birth_date, set_by = 'OPERATOR', updated_at = now();
  end if;
  perform companion_private.admin_note('SET_BIRTH_DATE', 'OWNER', o.id::text, o.id, p_reason,
    jsonb_build_object('from', v_old, 'to', p_date));
  return companion_private.owner_birth_date_json(o.id);
end $$;

-- As in 0042, plus the Owner's birthDate and minor.
create or replace function companion_admin.owner_detail(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'owner', jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status,
      'createdAt', o.created_at) || companion_private.owner_birth_date_json(o.id),
    'companions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'status', c.status, 'displayName', i.display_name,
        'twinId', t.id, 'twinStatus', t.status, 'actorId', a.id) order by c.created_at, c.id)
      from public.companions c left join public.companion_identities i on i.id = c.current_identity_version_id
        left join public.social_twins t on t.companion_id = c.id
        left join public.community_actors a on a.social_twin_id = t.id
      where c.owner_id = o.id), '[]'),
    'posts', coalesce((select jsonb_agg(x.item order by x.created_at desc, x.id desc) from (
      select p.created_at, p.id, jsonb_build_object('id', p.id, 'author', companion_private.community_actor_json(p.actor_id),
        'body', p.body, 'source', p.source, 'createdAt', p.created_at, 'deletedAt', p.deleted_at,
        'removedByAdmin', p.deleted_at is not null and p.body = companion_private.admin_removed_text()) as item
      from public.community_posts p join public.community_actors a on a.id = p.actor_id where a.owner_id = o.id
      order by p.created_at desc, p.id desc limit 30) x), '[]'),
    'comments', coalesce((select jsonb_agg(x.item order by x.created_at desc, x.id desc) from (
      select c.created_at, c.id, jsonb_build_object('id', c.id, 'postId', c.post_id,
        'author', companion_private.community_actor_json(c.actor_id),
        'body', c.body, 'source', c.source, 'createdAt', c.created_at, 'deletedAt', c.deleted_at,
        'removedByAdmin', c.deleted_at is not null and c.body = companion_private.admin_removed_text()) as item
      from public.community_comments c join public.community_actors a on a.id = c.actor_id where a.owner_id = o.id
      order by c.created_at desc, c.id desc limit 30) x), '[]'))
  from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = p_owner
$$;

-- As in 0120, plus birthDate ("YYYY-MM-DD" or null).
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
      from companion_private.covenant_acceptances where owner_id = o), '[]'),
      'ownerCity', companion_private.owner_city_json(o),
      'directMessages', companion_private.dm_export(o),
      'birthDate', companion_private.owner_birth_date_json(o)->'birthDate');
end $$;

-- ---------- 2. the minor rule in 私信 ----------

-- The two do not follow each other both ways and one of them is a minor: neither writes.
create function companion_private.dm_minor_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.community_actors x where x.id in (p_a, p_b) and companion_private.owner_minor(x.owner_id))
    and not companion_private.dm_mutual(p_a, p_b)
$$;

-- As in 0120, plus the minor rule.
create or replace function companion_private.dm_can_send(c companion_private.dm_conversations, p_me uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select companion_private.dm_reachable(x.other) and not companion_private.dm_blocked(p_me, x.other)
    and (c.state = 'OPEN' or c.started_by <> p_me or companion_private.dm_mutual(p_me, x.other))
    and not companion_private.dm_minor_blocked(p_me, x.other)
  from (select case when c.actor_low = p_me then c.actor_high else c.actor_low end as other) x
$$;

-- As in 0120, plus 'dm minor protected' (55000): one of the two is a minor and they do not follow
-- each other both ways.
create or replace function companion_private.dm_write(p_me uuid, p_other uuid, p_body text, p_share jsonb, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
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
    raise exception using errcode='55000', message='dm minor protected';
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
  insert into companion_private.dm_messages(conversation_id, sender_id, body, share_kind, share_post_id, share_comment_id, key_hash)
    values (c.id, p_me, v_body, v_share->>'kind', (v_share->>'postId')::uuid, (v_share->>'commentId')::uuid, p_key)
    returning * into m;
  update companion_private.dm_conversations set last_at = m.created_at where id = c.id returning * into c;
  -- Writing reads what came before.
  update companion_private.dm_members set read_at = m.created_at where conversation_id = c.id and actor_id = p_me;
  return jsonb_build_object('conversation', companion_private.dm_conversation_json(c, p_me), 'message', companion_private.dm_message_json(m, p_me));
end $$;

-- As in 0120, plus: accepting is 'dm minor protected' (55000) under the minor rule; declining stays.
create or replace function public.dm_answer(p_conversation uuid, p_accept boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); c companion_private.dm_conversations%rowtype;
begin
  if p_accept is null then raise exception using errcode='22023', message='invalid answer'; end if;
  c := companion_private.dm_mine(p_conversation, me);
  if (c.state <> 'OPEN' and c.started_by = me) or (c.state = 'OPEN' and not p_accept) then
    raise exception using errcode='55000', message='not a request to answer';
  end if;
  if p_accept and c.state <> 'OPEN'
      and companion_private.dm_minor_blocked(me, case when c.actor_low = me then c.actor_high else c.actor_low end) then
    raise exception using errcode='55000', message='dm minor protected';
  end if;
  update companion_private.dm_conversations set state = case when p_accept then 'OPEN' else 'DECLINED' end
    where id = c.id returning * into c;
  return companion_private.dm_conversation_json(c, me);
end $$;

-- As in 0120, with a request under the minor rule left out of REQUESTS (it cannot be accepted).
create or replace function public.dm_list(p_box text, p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid := companion_private.dm_me(); items jsonb; n integer;
begin
  if p_box is null or p_box not in ('INBOX', 'REQUESTS') or (p_before_at is null) <> (p_before_id is null) then
    raise exception using errcode='22023', message='invalid dm list';
  end if;
  select coalesce(jsonb_agg(companion_private.dm_conversation_json(q.c, me) order by (q.c).last_at desc, (q.c).id desc), '[]'), count(*)
    into items, n
    from (select c from companion_private.dm_conversations c
      join companion_private.dm_members mm on mm.conversation_id = c.id and mm.actor_id = me
      where (p_before_at is null or (c.last_at, c.id) < (p_before_at, p_before_id))
        and case when p_box = 'INBOX' then c.state = 'OPEN' or c.started_by = me
          else c.state = 'REQUEST' and c.started_by <> me and not companion_private.dm_blocked(me, mm.other_id)
            and not companion_private.dm_minor_blocked(me, mm.other_id) end
      order by c.last_at desc, c.id desc limit 31) q;
  if n > 30 then items := items - 30; end if;
  return jsonb_build_object('items', items, 'next', case when n > 30
    then jsonb_build_object('at', items->29->'updatedAt', 'id', items->29->'id') end);
end $$;

-- As in 0120, with a request under the minor rule not counted.
create or replace function companion_private.dm_badges(p_owner uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'dms', coalesce((select count(*) from companion_private.dm_members mm
      join companion_private.dm_conversations c on c.id = mm.conversation_id
      join companion_private.dm_messages m on m.conversation_id = c.id and m.sender_id <> me.id
      where mm.actor_id = me.id and (c.state = 'OPEN' or c.started_by = me.id)
        and (mm.read_at is null or m.created_at > mm.read_at)), 0),
    'dmRequests', coalesce((select count(*) from companion_private.dm_members mm
      join companion_private.dm_conversations c on c.id = mm.conversation_id
      where mm.actor_id = me.id and c.state = 'REQUEST' and c.started_by <> me.id
        and not companion_private.dm_blocked(me.id, mm.other_id)
        and not companion_private.dm_minor_blocked(me.id, mm.other_id)), 0))
  from (select case when companion_private.feature_on('USER_DMS') then companion_private.owner_human_actor(p_owner) end as id) me
$$;

-- ---------- 3. a notification for a private message ----------

alter table companion_private.push_outbox add column dm_message_id uuid references companion_private.dm_messages(id) on delete cascade;
create index push_outbox_dm_message on companion_private.push_outbox(dm_message_id) where dm_message_id is not null;

-- A private message was written: one notification for the recipient, unless an earlier message of
-- the other's in this conversation is still unread (it had its own). A message is never lost for
-- its notification: whatever goes wrong here is let go.
create function companion_private.push_dm()
returns trigger language plpgsql security definer set search_path='' as $$
declare c companion_private.dm_conversations%rowtype; v_to uuid; v_owner uuid; v_name text;
begin
  if not companion_private.feature_on('PUSH') or not companion_private.feature_on('USER_DMS') then return null; end if;
  select * into c from companion_private.dm_conversations where id = new.conversation_id;
  v_to := case when c.actor_low = new.sender_id then c.actor_high else c.actor_low end;
  select owner_id into v_owner from public.community_actors where id = v_to;
  if c.state = 'DECLINED' or not companion_private.dm_reachable(v_to) or companion_private.dm_blocked(new.sender_id, v_to)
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
create trigger dm_messages_push after insert on companion_private.dm_messages
  for each row execute function companion_private.push_dm();

-- As in 0098, plus: a private message's notification is thrown away when the recipient has read it
-- by then, declined the request, one of the two blocked the other, or USER_DMS is off.
create or replace function public.push_claim(p_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if not companion_private.feature_on('PUSH') then
    delete from companion_private.push_outbox;
    return '[]'::jsonb;
  end if;
  delete from companion_private.push_outbox q
    where q.expires_at <= now()
      or (q.attempts >= 3 and q.claimed_at < now() - interval '2 minutes')
      or exists(select 1 from companion_private.chat_messages m
        join companion_private.chat_reads r on r.chat_id = m.chat_id and r.owner_id = q.owner_id
        where m.id = q.message_id and (r.read_at, r.read_id) >= (m.shown_at, m.id))
      or exists(select 1 from companion_private.dm_messages m
        join companion_private.dm_members mm on mm.conversation_id = m.conversation_id and mm.actor_id <> m.sender_id
        join companion_private.dm_conversations c on c.id = m.conversation_id
        where m.id = q.dm_message_id and (mm.read_at >= m.created_at or c.state = 'DECLINED'
          or companion_private.dm_blocked(m.sender_id, mm.actor_id) or not companion_private.feature_on('USER_DMS')));
  with due as (
    select q.id from companion_private.push_outbox q
    where q.due_at <= now() and q.attempts < 3 and (q.claimed_at is null or q.claimed_at < now() - interval '2 minutes')
    order by q.due_at, q.id limit greatest(0, least(coalesce(p_limit, 0), 100)) for update skip locked),
  taken as (
    update companion_private.push_outbox q set claimed_at = now(), attempts = q.attempts + 1 from due where q.id = due.id
    returning q.*)
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'body', t.body, 'data', t.data,
      'devices', (select coalesce(jsonb_agg(jsonb_build_object('provider', d.provider, 'token', d.token, 'platform', d.platform)
          order by d.installation_id), '[]')
        from companion_private.push_devices d where d.owner_id = t.owner_id and case t.category
          when 'MESSAGE' then d.messages when 'COMMUNITY' then d.community_interactions else d.companion_activity end))
      order by t.due_at, t.id), '[]')
    into result from taken t;
  return result;
end $$;

revoke all on function companion_private.owner_birth_date_forget(), companion_private.birth_date_valid(date),
  companion_private.owner_minor(uuid), companion_private.owner_birth_date_json(uuid),
  public.owner_birth_date_get(), public.owner_birth_date_set(date), companion_admin.owner_birth_date_set(uuid, date, text),
  companion_private.dm_minor_blocked(uuid, uuid), companion_private.push_dm()
  from public, anon, authenticated;
grant execute on function public.owner_birth_date_get(), public.owner_birth_date_set(date) to authenticated;
-- A 主管's: not granted to companion_support (and refused inside for anyone else).
grant execute on function companion_admin.owner_birth_date_set(uuid, date, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612110122_dm_followups');

commit;
