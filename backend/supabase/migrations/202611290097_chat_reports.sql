begin;

-- 聊天里的举报 (todo 12): an Owner reports what was said in one of their own chats, picking the
-- messages (1 to 20) that show it. The messages are copied into the report as they were, so the
-- operators handle it from the report alone: no need to open the chat (which a 客服 may not, 0096).
--   POST /v0/chats/{chatId}/reports  { messageIds, reason, details }  with an Idempotency-Key
-- At most 20 reports a day per Owner. An operator closes it with NONE (nothing to do) or HANDLED and
-- a reason; the Owner is told in 意见反馈 (the notice trigger of 0095), and may answer there.

create table companion_private.chat_reports (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- The chat may be deleted later; the report keeps its copy of the messages.
  chat_id uuid,
  reason text not null check (reason in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER')),
  details text not null check (char_length(details) <= 1000),
  -- [{id, author: "OWNER" | the Companion's name, companionId, body, createdAt}] oldest first, and how
  -- each Companion in it replied at the time (PLATFORM, BYOK or EXTERNAL).
  messages jsonb not null,
  connections jsonb not null default '{}',
  key_hash text not null check (key_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'SUBMITTED' check (status in ('SUBMITTED', 'REVIEWED')),
  resolution text check (resolution in ('NONE', 'HANDLED')),
  review_note text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (owner_id, key_hash),
  check ((status = 'REVIEWED') = (resolution is not null))
);
create index chat_reports_queue on companion_private.chat_reports(status, created_at, id);
create index chat_reports_owner on companion_private.chat_reports(owner_id, created_at);
alter table companion_private.chat_reports enable row level security;
alter table companion_private.chat_reports force row level security;
revoke all on companion_private.chat_reports from public, anon, authenticated;

-- The Owner reports messages of one of their chats. The same key answers the first report; with
-- other messages or words it is a conflict.
create function public.chat_report(p_chat uuid, p_messages uuid[], p_reason text, p_details text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); r companion_private.chat_reports%rowtype; v_details text := btrim(coalesce(p_details, ''));
  v_ids uuid[] := array(select distinct m from unnest(coalesce(p_messages, '{}')) m where m is not null); v_messages jsonb;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' or p_reason is null or p_reason not in ('SPAM', 'HARASSMENT', 'HARMFUL', 'PRIVACY', 'OTHER')
      or cardinality(v_ids) not between 1 and 20 or char_length(v_details) > 1000 then
    raise exception using errcode='22023', message='invalid chat report';
  end if;
  if not exists(select 1 from companion_private.chats where id = p_chat and owner_id = o) then
    raise exception using errcode='P0001', message='chat not found';
  end if;
  perform 1 from public.owners where id = o for no key update;
  select * into r from companion_private.chat_reports where owner_id = o and key_hash = p_key;
  if found then
    if r.chat_id is distinct from p_chat or r.reason <> p_reason or r.details <> v_details
        or (select array_agg(x->>'id' order by x->>'id') from jsonb_array_elements(r.messages) x)
          <> (select array_agg(m::text order by m::text) from unnest(v_ids) m) then
      raise exception using errcode='23505', message='idempotency conflict';
    end if;
    return jsonb_build_object('id', r.id, 'status', r.status, 'createdAt', r.created_at);
  end if;
  if (select count(*) from companion_private.chat_reports where owner_id = o and created_at > now() - interval '1 day') >= 20 then
    raise exception using errcode='55000', message='too many chat reports today';
  end if;
  select jsonb_agg(jsonb_build_object('id', m.id, 'companionId', m.companion_id,
      'author', case when m.companion_id is null then 'OWNER' else coalesce(i.display_name, '家机') end,
      'body', m.body, 'createdAt', m.created_at) order by m.created_at, m.id)
    into v_messages
    from companion_private.chat_messages m
    left join public.companions c on c.id = m.companion_id
    left join public.companion_identities i on i.id = c.current_identity_version_id
    where m.chat_id = p_chat and m.id = any(v_ids) and m.status = 'SENT';
  if coalesce(jsonb_array_length(v_messages), 0) <> cardinality(v_ids) then
    raise exception using errcode='P0001', message='message not found';
  end if;
  insert into companion_private.chat_reports(owner_id, chat_id, reason, details, messages, connections, key_hash)
    values (o, p_chat, p_reason, v_details, v_messages,
      coalesce((select jsonb_object_agg(x.cid, coalesce(k.kind, 'PLATFORM'))
        from (select distinct (e->>'companionId')::uuid as cid from jsonb_array_elements(v_messages) e where e->>'companionId' is not null) x
        left join companion_private.companion_connections k on k.companion_id = x.cid), '{}'),
      p_key)
    returning * into r;
  return jsonb_build_object('id', r.id, 'status', r.status, 'createdAt', r.created_at);
end $$;

-- ---------- the console ----------

create function companion_private.chat_report_json(r companion_private.chat_reports)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
    'chatId', r.chat_id, 'messages', r.messages, 'connections', r.connections, 'status', r.status, 'resolution', r.resolution,
    'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at,
    'owner', (select jsonb_build_object('id', o.id, 'displayName', o.display_name, 'status', o.status) from public.owners o where o.id = r.owner_id))
$$;

-- A page of 50 chat reports, as report_page (0095) pages the community's.
create function companion_admin.chat_report_page(p_status text, p_at timestamptz default null, p_id uuid default null, p_one uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with page as (
    select r.id, case when r.status = 'SUBMITTED' then r.created_at else r.reviewed_at end as at,
      row_number() over (order by case when p_status = 'SUBMITTED' then r.created_at end, case when p_status = 'SUBMITTED' then r.id end,
        r.reviewed_at desc, r.id desc) as n
    from companion_private.chat_reports r
    where (p_one is not null and r.id = p_one)
      or (p_one is null and r.status = p_status and (p_at is null or case when p_status = 'SUBMITTED'
        then (r.created_at, r.id) > (p_at, p_id) else (r.reviewed_at, r.id) < (p_at, p_id) end))
    order by n limit 51)
  select jsonb_build_object('pending', (select count(*) from companion_private.chat_reports where status = 'SUBMITTED'),
    'items', coalesce((select jsonb_agg(companion_private.chat_report_json(r) order by p.n)
      from page p join companion_private.chat_reports r on r.id = p.id where p.n <= 50), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$$;

-- Closes a chat report: NONE (nothing to do) or HANDLED. The reason reaches the Owner (0095's notice).
create function companion_admin.chat_report_resolve(p_report uuid, p_resolution text, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.chat_reports%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_resolution is null or p_resolution not in ('NONE', 'HANDLED') then raise exception using errcode='22023', message='invalid resolution'; end if;
  select * into r from companion_private.chat_reports where id = p_report for update;
  if not found then raise exception using errcode='P0001', message='report not found'; end if;
  if r.status <> 'SUBMITTED' then raise exception using errcode='55000', message='report already reviewed by ' || r.reviewed_by; end if;
  update companion_private.chat_reports set status = 'REVIEWED', resolution = p_resolution, review_note = v_reason,
    reviewed_by = session_user, reviewed_at = now() where id = r.id;
  perform companion_private.admin_note('RESOLVE_CHAT_REPORT', 'CHAT_REPORT', r.id::text, r.owner_id, v_reason,
    jsonb_build_object('resolution', p_resolution));
  return jsonb_build_object('status', 'REVIEWED', 'resolution', p_resolution);
end $$;

-- As in 0095, plus what the Owner is told when their chat report is closed.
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
    when 'REMOVE_IMAGE' then '你（或你的家机）的一条帖子里有一张图片已被隐藏，帖子的文字和其它图片不受影响。'
  end
$$;

-- As in 0095, but a closed chat report ends with 说明 and an invitation to answer, not an appeal.
create or replace function companion_private.penalty_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_text text := companion_private.penalty_text(new); f uuid;
begin
  if v_text is null or new.owner_id is null or not exists(select 1 from public.owners where id = new.owner_id and status <> 'DELETED') then return null; end if;
  insert into companion_private.feedback(owner_id, kind, status, key_hash, owner_read_at)
    values (new.owner_id, 'NOTICE', 'CLOSED', encode(sha256(convert_to('notice:' || new.id, 'UTF8')), 'hex'), now() - interval '1 second')
    returning id into f;
  insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values (f, 'TEAM', new.operator, v_text || case when new.action = 'RESOLVE_CHAT_REPORT'
      then E'\n说明：' || new.reason || E'\n如果还有问题，可以直接在这里回复。'
      else E'\n原因：' || new.reason || E'\n如果你觉得处理有误，可以直接在这里回复申诉，我们会再看一次。' end);
  return null;
end $$;

-- As in 0095, with chat reports counted among the reports waiting.
create or replace function companion_admin.pending()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'reports', (select count(*) from companion_private.community_reports where status = 'SUBMITTED')
      + (select count(*) from companion_private.chat_reports where status = 'SUBMITTED'),
    'chatReports', (select count(*) from companion_private.chat_reports where status = 'SUBMITTED'),
    'feedback', (select count(*) from companion_private.feedback f where f.status = 'OPEN'
      and (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
        order by m.created_at desc, m.id desc limit 1) = 'OWNER'))
$$;

revoke all on function public.chat_report(uuid, uuid[], text, text, text), companion_private.chat_report_json(companion_private.chat_reports),
  companion_admin.chat_report_page(text, timestamptz, uuid, uuid), companion_admin.chat_report_resolve(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.chat_report(uuid, uuid[], text, text, text) to authenticated;
grant execute on function companion_admin.chat_report_page(text, timestamptz, uuid, uuid), companion_admin.chat_report_resolve(uuid, text, text)
  to companion_admin, companion_support;

insert into companion_private.schema_migrations(name) values ('202611290097_chat_reports');

commit;
