begin;

-- 危机关怀 (拟人化互动服务办法; docs/LEGAL_COMPLIANCE.txt): when an Owner's message to their
-- Companions shows thoughts of suicide or self-harm, the team can see that it happened, and the
-- Owner is told where to find help.
--
--  * The API server decides (a conservative phrase list, backend/src/chat/crisis.ts) and calls
--    chat_crisis_note for the Owner's message, once it is stored: 1:1 and group chats, typed and
--    spoken (transcribed). Every Companion (platform model, own key, own agent) is covered, because
--    it happens on the Owner's send, not on the reply.
--  * Kept: who, which chat and message, how serious (HIGH: clear intent or a plan; CONCERN:
--    hopelessness) and what kind of phrase. Never the words: reading them goes through the
--    console's private-chat reading (with a reason, logged; a 客服 needs a 主管's approval).
--  * HIGH: the Owner gets a system notice (NOTICE) in their conversation with the team (官方对话,
--    0100) with the help lines, at most once in 24 hours. The wording is the console's prompt block
--    CRISIS_HELP, sent along by the API server, so the numbers can be fixed without a release.
--  * The console lists the events for 主管 and 客服 (crisis_page).

create table companion_private.crisis_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- Kept when the chat, the message or the Companion goes: the record is the team's.
  chat_id uuid references companion_private.chats(id) on delete set null,
  message_id uuid unique references companion_private.chat_messages(id) on delete set null,
  -- A one-to-one chat's Companion; null for a group (the console shows the chat's members).
  companion_id uuid references public.companions(id) on delete set null,
  level text not null check (level in ('HIGH', 'CONCERN')),
  category text not null check (category in ('SUICIDE', 'SELF_HARM', 'METHOD', 'HOPELESS')),
  -- The help notice was sent for this one.
  notified boolean not null default false,
  created_at timestamptz not null default now()
);
create index crisis_events_page on companion_private.crisis_events(created_at desc, id desc);
create index crisis_events_owner on companion_private.crisis_events(owner_id, created_at desc) where notified;
alter table companion_private.crisis_events enable row level security;
alter table companion_private.crisis_events force row level security;
revoke all on companion_private.crisis_events from public, anon, authenticated;

-- Server only: the signed-in Owner's message p_message in p_chat showed a crisis. Recorded once per
-- message (a retried send answers the first). For HIGH with a notice text, the notice goes to the
-- Owner's conversation with the team unless one went in the last 24 hours. Returns { recorded, notified }.
create function public.chat_crisis_note(p_chat uuid, p_message uuid, p_level text, p_category text, p_notice text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); c companion_private.chats%rowtype; f uuid; e uuid; v_notify boolean := false;
begin
  if p_level is null or p_level not in ('HIGH', 'CONCERN') or p_category is null
      or p_category not in ('SUICIDE', 'SELF_HARM', 'METHOD', 'HOPELESS') then
    raise exception using errcode='22023', message='invalid crisis note';
  end if;
  select * into c from companion_private.chats where id = p_chat and owner_id = o;
  if not found or not exists(select 1 from companion_private.chat_messages m
      where m.id = p_message and m.chat_id = c.id and m.companion_id is null) then
    raise exception using errcode='P0001', message='message not found';
  end if;
  -- One at a time per Owner, so two sends cannot both send the notice.
  f := companion_private.support_of(o);
  perform 1 from companion_private.feedback where id = f for update;
  if exists(select 1 from companion_private.crisis_events where message_id = p_message) then
    return jsonb_build_object('recorded', false, 'notified', false);
  end if;
  v_notify := p_level = 'HIGH' and nullif(btrim(coalesce(p_notice, '')), '') is not null
    and not exists(select 1 from companion_private.crisis_events x where x.owner_id = o and x.notified and x.created_at > now() - interval '24 hours');
  insert into companion_private.crisis_events(owner_id, chat_id, message_id, companion_id, level, category, notified)
    values (o, c.id, p_message, c.direct_companion_id, p_level, p_category, v_notify) returning id into e;
  if v_notify then
    insert into companion_private.feedback_messages(feedback_id, author, operator, body)
      values (f, 'NOTICE', 'system', companion_private.feedback_body(p_notice));
    update companion_private.feedback set updated_at = now() where id = f;
  end if;
  return jsonb_build_object('recorded', true, 'notified', v_notify);
end $$;

-- Console (主管 and 客服): 50 events, newest first, after the cursor (createdAt, id). No words of the
-- Owner: to read the chat, the console's private-chat reading (reason, log, approval for a 客服).
create function companion_admin.crisis_page(p_before_at timestamptz default null, p_before_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare items jsonb; n integer;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'createdAt', q.created_at, 'level', q.level, 'category', q.category,
      'notified', q.notified, 'chatId', q.chat_id, 'messageId', q.message_id,
      'owner', jsonb_build_object('id', q.owner_id, 'displayName', ow.display_name, 'status', ow.status),
      'companion', case when q.companion_id is null then null else jsonb_build_object('id', q.companion_id, 'displayName',
        (select i.display_name from public.companions cc join public.companion_identities i on i.id = cc.current_identity_version_id
          where cc.id = q.companion_id)) end,
      'members', case when q.chat_id is null then '[]'::jsonb else companion_private.chat_members_json(q.chat_id) end,
      'before', (select count(*) from companion_private.crisis_events y where y.owner_id = q.owner_id and (y.created_at, y.id) < (q.created_at, q.id)))
    order by q.created_at desc, q.id desc), '[]') into items
  from (select * from companion_private.crisis_events x
    where p_before_at is null or (x.created_at, x.id) < (p_before_at, p_before_id)
    order by x.created_at desc, x.id desc limit 51) q
  left join public.owners ow on ow.id = q.owner_id;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  return jsonb_build_object('items', items, 'next', case when n > 50 then jsonb_build_object(
    'at', items->49->>'createdAt', 'id', items->49->>'id') end);
end $$;

revoke all on function public.chat_crisis_note(uuid, uuid, text, text, text), companion_admin.crisis_page(timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.chat_crisis_note(uuid, uuid, text, text, text) to companion_api;
grant execute on function companion_admin.crisis_page(timestamptz, uuid) to companion_admin, companion_support;

insert into companion_private.schema_migrations(name) values ('202612110124_crisis_care');
commit;
