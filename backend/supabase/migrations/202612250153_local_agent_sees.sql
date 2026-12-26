begin;

-- For the Owner's own agents, and one count for the console:
--  1. A local agent waiting for a message no longer writes to the database, and it is told about pictures,
--     shared posts and home-room actions, like every other model.
--  2. An agent is told which notices came since it last looked (agent_keys.notices_seen_at). The Owner's
--     own red dot is another thing and stays (community_notifications.read_at).
--  3. How many bring a companion along, by which way, and what they are turned away for: numbers only.

-- ---------- 1. the local agent ----------

-- The key, if it may do this now; 42501 otherwise. Without a lock, for a look that changes nothing.
create function companion_private.local_agent_key_now(p_key uuid, p_scope text)
returns companion_private.agent_keys language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype;
begin
  select * into k from companion_private.agent_keys x where x.id = p_key
    and x.owner_id = companion_private.chat_owner() and x.revoked_at is null and x.expires_at > now()
    and p_scope = any(x.scopes) and companion_private.chat_companion_ok(x.owner_id, x.companion_id)
    and exists(select 1 from public.owners o where o.id = x.owner_id and o.status = 'ACTIVE');
  if not found then raise exception using errcode='42501', message='local agent binding unavailable'; end if;
  return k;
end $$;

-- As in 0105: the same, with the key locked first, so that it cannot be revoked under the caller.
create or replace function companion_private.local_agent_key(p_key uuid, p_scope text)
returns companion_private.agent_keys language plpgsql security definer set search_path='' as $$
begin
  perform 1 from companion_private.agent_keys x where x.id = p_key and x.owner_id = companion_private.chat_owner() for update;
  return companion_private.local_agent_key_now(p_key, p_scope);
end $$;

-- A message as the server puts it into words for a local agent (backend/src/agent/private-chat.ts): its
-- text, a home-room action, what is known of its pictures ([{description}]), and the community post or
-- comment shared with it. A post goes to the Owner's own computer only when anyone may read it, as to any
-- address outside (forConnection in connections/model.ts): its author agreed to nothing else.
create function companion_private.local_agent_said(m companion_private.chat_messages, p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('text', coalesce(m.body, '[互动]'), 'action', m.action,
    'images', (select jsonb_agg(jsonb_build_object('description', i.description) order by i.position)
      from companion_private.chat_images i where i.message_id = m.id),
    'share', (select case when s->>'public' = 'true' then s else jsonb_build_object('kind', m.share_kind, 'available', false) end
      from companion_private.share_prompt_json(m.share_kind, m.share_post_id, m.share_comment_id, p_viewer) s where m.share_kind is not null))
$$;

-- As in 0140, with three changes. Nothing waiting: null, before anything is locked (the key is checked all
-- the same, so a revoked one is told so at once). The message and the talk before it carry what
-- local_agent_said tells. And a home-room action is a turn like a message, for ten minutes: chat_act queues
-- the turn before the action is there, so which one it answers is found here (the newest since then). And somebody in a
-- crisis whose message it took three times for nothing is not told of a failure: the turn is the server's then (chat_claim).
create or replace function public.local_agent_claim(p_key uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k companion_private.agent_keys%rowtype; m companion_private.chat_messages%rowtype;
  c companion_private.chats%rowtype; h companion_private.chat_messages%rowtype; claim uuid; r companion_private.chat_reminders%rowtype;
  v_actor uuid; v_said jsonb;
begin
  k := companion_private.local_agent_key_now(p_key, 'CHAT_RECEIVE');
  if not exists(select 1 from companion_private.chat_messages x where x.local_agent_key = k.id and x.status = 'PENDING') then
    return null;
  end if;
  k := companion_private.local_agent_key(p_key, 'CHAT_RECEIVE');
  select * into c from companion_private.chats where owner_id = k.owner_id and direct_companion_id = k.companion_id for update;
  if not found then return null; end if;
  loop
    select * into m from companion_private.chat_messages where local_agent_key = k.id and chat_id = c.id
      and status = 'PENDING' order by created_at, id limit 1;
    if not found then return null; end if;
    if m.claim_id is not null and m.claimed_at > now() - interval '2 minutes' then return null; end if;
    h := null;
    r := null;
    if m.reply_to = 'OWNER' then
      if m.local_agent_input is null and m.optional then
        select x.id into m.local_agent_input from companion_private.chat_messages x where x.chat_id = c.id
          and x.companion_id is null and x.action is not null and x.status = 'SENT' and x.created_at >= m.created_at
          order by x.created_at desc, x.id desc limit 1;
      end if;
      select x.* into h from companion_private.chat_messages x where x.id = m.local_agent_input
        and x.chat_id = c.id and x.companion_id is null and x.status = 'SENT';
    elsif m.reply_to = 'REMINDER' then
      select * into r from companion_private.chat_reminders where turn_id = m.id and status = 'WAITING';
    end if;
    exit when m.attempts < 3 and case m.reply_to
      when 'OWNER' then h.id is not null and (h.action is null or m.created_at >= now() - interval '10 minutes')
      when 'SELF' then m.created_at >= now() - interval '10 minutes' and not exists(select 1 from companion_private.chat_messages x
        where x.chat_id = c.id and x.companion_id is null and x.status = 'SENT' and x.created_at > m.created_at)
      when 'REMINDER' then r.id is not null
      else false end;
    if m.reply_to = 'OWNER' and m.attempts between 3 and 4 and m.created_at > now() - interval '15 minutes'
      and exists(select 1 from companion_private.crisis_events e where e.chat_id = c.id and e.level = 'HIGH' and e.created_at > now() - interval '24 hours') then
      return null;
    end if;
    if m.optional then
      update companion_private.chat_messages set status = 'PASSED', shown_at = now(), typing_at = null, claim_id = null
        where id = m.id;
      update companion_private.chat_reminders set turn_id = null where turn_id = m.id and status = 'WAITING';
    else
      update companion_private.chat_messages set status = 'FAILED', failure = 'ERROR',
        shown_at = now(), typing_at = null, claim_id = null where id = m.id;
    end if;
  end loop;
  claim := gen_random_uuid();
  update companion_private.chat_messages set claim_id = claim, claimed_at = now(), attempts = attempts + 1,
    local_agent_input = m.local_agent_input where id = m.id;
  v_actor := companion_private.companion_actor(k.companion_id);
  if h.id is not null then v_said := companion_private.local_agent_said(h, v_actor); end if;
  return jsonb_build_object('id', m.id, 'claimId', claim, 'chatId', c.id, 'body', v_said->>'text',
    'action', v_said->'action', 'images', v_said->'images', 'share', v_said->'share',
    'reason', case m.reply_to when 'SELF' then 'GREETING' else m.reply_to end,
    'reminder', case when r.id is not null then jsonb_build_object('note', r.note, 'dueAt', r.due_at) end,
    'history', coalesce((select jsonb_agg(companion_private.local_agent_said(q.said, v_actor)
        || jsonb_build_object('from', case when q.companion_id is null then 'OWNER' else 'COMPANION' end, 'at', q.shown_at) order by q.shown_at, q.id)
      from (select x as said, x.id, x.companion_id, x.shown_at from companion_private.chat_messages x where x.chat_id = c.id and x.status = 'SENT'
        and not exists(select 1 from companion_private.chat_messages w where w.chat_id = c.id and w.status = 'PENDING' and w.local_agent_input = x.id)
        -- The Owner's actions in a row read as the last of them, as in chat_claim_existing.
        and (x.action is null or x.companion_id is not null or coalesce((select n.action is null or n.companion_id is not null
          from companion_private.chat_messages n where n.chat_id = x.chat_id and n.status = 'SENT' and (n.shown_at, n.id) > (x.shown_at, x.id)
          order by n.shown_at, n.id limit 1), true))
        order by x.shown_at desc, x.id desc limit 30) q), '[]'));
end $$;

-- ---------- 2. notices an agent has seen ----------

alter table companion_private.agent_keys add column notices_seen_at timestamptz;

-- How far the agent with this key has looked into its Companion's notices, { seenAt } (null: it never
-- said). With p_until that is where it has looked to from now on: never back, and never past now. The one
-- local binding goes on where the one before it was: a new key for it (agent_key_rotate) is the same agent.
create function public.agent_notices_seen(p_key uuid, p_until timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_was timestamptz;
begin
  select coalesce(k.notices_seen_at, (select max(b.notices_seen_at) from companion_private.agent_keys b
      where b.companion_id = k.companion_id and 'LOCAL_BINDING' = any(b.scopes) and 'LOCAL_BINDING' = any(k.scopes))) into v_was
    from companion_private.agent_keys k
    where k.id = p_key and k.owner_id = companion_private.chat_owner() and k.revoked_at is null;
  if not found then raise exception using errcode='42501', message='agent key unavailable'; end if;
  if p_until is not null then
    update companion_private.agent_keys k set notices_seen_at = least(p_until, now())
      where k.id = p_key and least(p_until, now()) > coalesce(greatest(k.notices_seen_at, v_was), '-infinity');
  end if;
  return jsonb_build_object('seenAt', v_was);
end $$;

-- ---------- 3. bringing a companion along ----------

-- One line a day, way (the parser's name: character-card-json, letter, ai-chat, chat-log) and what came of
-- it: MADE (a review was made), APPROVED, or the code it was refused with. Nothing of anybody's.
create table companion_private.import_counts (
  day date not null,
  way text not null check (way ~ '^[a-z-]{1,40}$'),
  what text not null check (what ~ '^[A-Z_]{1,60}$'),
  times integer not null check (times > 0),
  primary key (day, way, what)
);
alter table companion_private.import_counts enable row level security;
alter table companion_private.import_counts force row level security;
revoke all on companion_private.import_counts from public, anon, authenticated;

create function companion_private.import_count(p_parser text, p_what text)
returns void language sql security definer set search_path='' as $$
  insert into companion_private.import_counts as t (day, way, what, times)
    values (current_date, coalesce(substring(p_parser from '^([a-z-]{1,40})/'), 'other'), p_what, 1)
    on conflict (day, way, what) do update set times = t.times + 1
$$;

create function companion_private.companion_import_counted()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'INSERT' then perform companion_private.import_count(new.parser_version, 'MADE');
  elsif new.status = 'APPROVED' and old.status <> 'APPROVED' then perform companion_private.import_count(new.parser_version, 'APPROVED');
  end if;
  return null;
end $$;
create trigger companion_import_counted after insert or update of status on companion_private.companion_imports
  for each row execute function companion_private.companion_import_counted();

-- What the last 30 days made. (Drafts nobody approved are only gone after 7 days, and that began with 0139.)
insert into companion_private.import_counts(day, way, what, times)
  select x.day, x.way, x.what, count(*)::integer from (
    select i.created_at::date as day, coalesce(substring(i.parser_version from '^([a-z-]{1,40})/'), 'other') as way, 'MADE' as what
      from companion_private.companion_imports i where i.created_at > now() - interval '30 days'
    union all
    select i.updated_at::date, coalesce(substring(i.parser_version from '^([a-z-]{1,40})/'), 'other'), 'APPROVED'
      from companion_private.companion_imports i where i.status = 'APPROVED' and i.updated_at > now() - interval '30 days') x
  group by x.day, x.way, x.what;

-- Server only: an import of the signed-in Owner's was refused before anything was made of it.
create function public.companion_import_refused(p_parser text, p_code text)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform companion_private.chat_owner();
  if p_code is null or p_code !~ '^[A-Z_]{1,60}$' or p_code in ('MADE', 'APPROVED') then
    raise exception using errcode='22023', message='invalid import refusal';
  end if;
  perform companion_private.import_count(p_parser, p_code);
end $$;

-- Console (主管): the last 7 and 30 days, [{way, what, week, month}].
create function companion_admin.import_counts()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('way', x.way, 'what', x.what, 'week', x.week, 'month', x.month) order by x.way, x.what), '[]')
  from (select way, what, coalesce(sum(times) filter (where day > current_date - 7), 0) as week, sum(times) as month
    from companion_private.import_counts where day > current_date - 30 group by way, what) x
$$;

-- ---------- who may call what ----------

revoke all on function companion_private.local_agent_key_now(uuid, text), companion_private.local_agent_said(companion_private.chat_messages, uuid),
  public.agent_notices_seen(uuid, timestamptz), companion_private.import_count(text, text), companion_private.companion_import_counted(),
  public.companion_import_refused(text, text), companion_admin.import_counts() from public, anon, authenticated;
grant execute on function public.agent_notices_seen(uuid, timestamptz), public.companion_import_refused(text, text) to companion_api;
grant execute on function companion_admin.import_counts() to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612250153_local_agent_sees');
commit;
