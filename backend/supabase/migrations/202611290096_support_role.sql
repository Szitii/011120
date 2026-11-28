begin;

-- Two kinds of operator in the console (#140 follow-up, 2026-11-29):
--   主管 (supervisor): a member of companion_admin, as every operator was until now. Everything.
--   客服 (support):    a member of companion_support. Reports, feedback, Owners (suspending too),
--                      removing content and images, and within limits:
--     * a private chat only after a 主管 approved their request for that chat, for 24 hours;
--     * credits only up to a 主管's limits: 500 a change and 2000 a UTC day by default.
--   A 客服 cannot undo what a 主管 punished (a suspension, a removed post, comment or image); a 主管 can undo anything.
--   The database decides, not the console: a 客服 login can call only the functions granted below,
--   and the two limits are checked inside chat_read and wallet_adjust.
-- A 客服 login: create role <name> login password '...' in role companion_support;

do $$ begin create role companion_support nologin; exception when duplicate_object then null; end $$;
grant usage on schema companion_admin to companion_support;

-- Whether the operator calling is a 主管 (a superuser is one too).
create function companion_private.admin_supervisor()
returns boolean language sql stable set search_path='' as $$
  select pg_catalog.pg_has_role(session_user, 'companion_admin', 'MEMBER')
$$;

create table companion_private.support_limits (
  singleton boolean primary key default true check (singleton),
  credits_per_action integer not null default 500 check (credits_per_action between 0 and 100000000),
  credits_per_day integer not null default 2000 check (credits_per_day between 0 and 100000000),
  chat_access_hours integer not null default 24 check (chat_access_hours between 1 and 168),
  updated_at timestamptz not null default now()
);
insert into companion_private.support_limits default values;
alter table companion_private.support_limits enable row level security;
alter table companion_private.support_limits force row level security;
revoke all on companion_private.support_limits from public, anon, authenticated;

create table companion_private.chat_access_requests (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references companion_private.chats(id) on delete cascade,
  owner_id uuid not null,
  requested_by text not null default session_user,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  status text not null default 'PENDING' check (status in ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by text,
  decision_note text,
  decided_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'PENDING') = (decided_at is null)),
  check ((status = 'APPROVED') = (expires_at is not null))
);
create index admin_log_by_operator on companion_private.admin_log(operator, action, created_at);
create index chat_access_requests_mine on companion_private.chat_access_requests(requested_by, created_at desc);
create index chat_access_requests_waiting on companion_private.chat_access_requests(created_at) where status = 'PENDING';
alter table companion_private.chat_access_requests enable row level security;
alter table companion_private.chat_access_requests force row level security;
revoke all on companion_private.chat_access_requests from public, anon, authenticated;

create function companion_private.chat_access_json(r companion_private.chat_access_requests)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', r.id, 'chatId', r.chat_id, 'ownerId', r.owner_id, 'requestedBy', r.requested_by, 'reason', r.reason,
    'status', case when r.status = 'APPROVED' and r.expires_at <= now() then 'EXPIRED' else r.status end,
    'decidedBy', r.decided_by, 'decisionNote', r.decision_note, 'decidedAt', r.decided_at, 'expiresAt', r.expires_at,
    'createdAt', r.created_at, 'members', companion_private.chat_members_json(r.chat_id))
$$;

-- Who is calling: their login, 主管 or not, the 客服 limits, and the credits they changed today.
create function companion_admin.whoami()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('login', session_user::text, 'supervisor', companion_private.admin_supervisor(),
    'limits', jsonb_build_object('creditsPerAction', l.credits_per_action, 'creditsPerDay', l.credits_per_day,
      'chatAccessHours', l.chat_access_hours, 'updatedAt', l.updated_at),
    'creditsToday', coalesce((select sum(abs((x.detail->>'credits')::bigint)) from companion_private.admin_log x
      where x.action = 'WALLET_ADJUST' and x.operator = session_user
        and x.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0))
  from companion_private.support_limits l
$$;

-- A 客服 asks to read one chat; asking again while one is waiting or valid answers that one.
create function companion_admin.chat_access_request(p_chat uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; r companion_private.chat_access_requests%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  select * into c from companion_private.chats where id = p_chat;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended('chat-access:' || session_user || ':' || p_chat::text, 0));
  select * into r from companion_private.chat_access_requests where chat_id = p_chat and requested_by = session_user
    and (status = 'PENDING' or (status = 'APPROVED' and expires_at > now())) order by created_at desc limit 1;
  if found then return companion_private.chat_access_json(r); end if;
  insert into companion_private.chat_access_requests(chat_id, owner_id, reason) values (c.id, c.owner_id, v_reason) returning * into r;
  perform companion_private.admin_note('REQUEST_CHAT_ACCESS', 'CHAT', c.id::text, c.owner_id, v_reason, jsonb_build_object('request', r.id));
  return companion_private.chat_access_json(r);
end $$;

-- A 主管 lets a 客服 read the chat for chat_access_hours, or says no.
create function companion_admin.chat_access_decide(p_request uuid, p_approve boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r companion_private.chat_access_requests%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  if p_approve is null then raise exception using errcode='22023', message='approve must be true or false'; end if;
  select * into r from companion_private.chat_access_requests where id = p_request for update;
  if not found then raise exception using errcode='P0001', message='request not found'; end if;
  if r.status <> 'PENDING' then raise exception using errcode='55000', message='request already decided'; end if;
  update companion_private.chat_access_requests set status = case when p_approve then 'APPROVED' else 'REJECTED' end,
      decided_by = session_user, decision_note = v_reason, decided_at = now(),
      expires_at = case when p_approve then now() + make_interval(hours => (select chat_access_hours from companion_private.support_limits)) end
    where id = r.id returning * into r;
  perform companion_private.admin_note(case when p_approve then 'APPROVE_CHAT_ACCESS' else 'REJECT_CHAT_ACCESS' end, 'CHAT', r.chat_id::text,
    r.owner_id, v_reason, jsonb_build_object('request', r.id, 'requestedBy', r.requested_by));
  return companion_private.chat_access_json(r);
end $$;

-- The requests: for a 主管 every waiting one and the 50 last decided; for a 客服 their own 50 last.
create function companion_admin.chat_access_list()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.chat_access_json(q) order by q.status <> 'PENDING', q.created_at desc)
    from (
      select r.* from companion_private.chat_access_requests r where companion_private.admin_supervisor() and r.status = 'PENDING'
      union all
      (select r.* from companion_private.chat_access_requests r
        where case when companion_private.admin_supervisor() then r.status <> 'PENDING' else r.requested_by = session_user end
        order by r.created_at desc limit 50)) q), '[]'))
$$;

-- A 主管 sets the 客服 limits.
create function companion_admin.support_limits_set(p_per_action integer, p_per_day integer, p_hours integer, p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare l companion_private.support_limits%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if not companion_private.admin_supervisor() then raise exception using errcode='42501', message='only a supervisor decides'; end if;
  select * into l from companion_private.support_limits for update;
  update companion_private.support_limits set credits_per_action = p_per_action, credits_per_day = p_per_day,
    chat_access_hours = p_hours, updated_at = now();
  perform companion_private.admin_note('SUPPORT_LIMITS', 'SUPPORT_LIMITS', 'support', null, v_reason, jsonb_build_object(
    'creditsPerAction', p_per_action, 'creditsPerDay', p_per_day, 'chatAccessHours', p_hours,
    'before', jsonb_build_object('creditsPerAction', l.credits_per_action, 'creditsPerDay', l.credits_per_day, 'chatAccessHours', l.chat_access_hours)));
  return jsonb_build_object('creditsPerAction', p_per_action, 'creditsPerDay', p_per_day, 'chatAccessHours', p_hours);
end $$;

-- Undoing a punishment: a 主管's only by a 主管 (a 主管 may undo anyone's). Checked when the undo is
-- written to the log, in the same transaction as the undo itself, so a refusal undoes nothing.
-- An operator whose login no longer exists counts as a 主管.
create function companion_private.admin_undo_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_by text;
begin
  if companion_private.admin_supervisor() then return new; end if;
  select l.operator into v_by from companion_private.admin_log l
    where l.target_type = new.target_type and l.target_id = new.target_id
      and l.action = case new.action when 'RESTORE_OWNER' then 'SUSPEND_OWNER' when 'RESTORE_TWIN' then 'SUSPEND_TWIN'
        else 'REMOVE_' || substr(new.action, 9) end
    order by l.id desc limit 1;
  if v_by is not null and (pg_catalog.to_regrole(v_by) is null or pg_catalog.pg_has_role(v_by, 'companion_admin', 'MEMBER')) then
    raise exception using errcode='42501', message='only a supervisor can undo this';
  end if;
  return new;
end $$;
create trigger admin_log_undo_guard before insert on companion_private.admin_log
  for each row when (new.action in ('RESTORE_OWNER', 'RESTORE_TWIN', 'RESTORE_POST', 'RESTORE_COMMENT', 'RESTORE_IMAGE'))
  execute function companion_private.admin_undo_guard();

-- As in 0044, and a 客服 needs an approved request for this chat.
create or replace function companion_admin.chat_read(p_chat uuid, p_reason text, p_before_at timestamptz default null,
  p_before_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c companion_private.chats%rowtype; items jsonb; n integer; last_item jsonb;
begin
  if (p_before_at is null) <> (p_before_id is null) then raise exception using errcode='22023', message='invalid cursor'; end if;
  select * into c from companion_private.chats where id = p_chat;
  if not found then raise exception using errcode='P0001', message='chat not found'; end if;
  -- 客服 read only a chat a 主管 let them read, until it runs out.
  if not companion_private.admin_supervisor() and not exists(select 1 from companion_private.chat_access_requests r
      where r.chat_id = c.id and r.requested_by = session_user and r.status = 'APPROVED' and r.expires_at > now()) then
    raise exception using errcode='42501', message='chat access not approved';
  end if;
  perform companion_private.admin_note('READ_CHAT', 'CHAT', c.id::text, c.owner_id, p_reason,
    jsonb_build_object('before', p_before_at));
  select coalesce(jsonb_agg(q.item order by q.created_at desc, q.id desc), '[]') into items from (
    select m.created_at, m.id, jsonb_build_object('id', m.id, 'companionId', m.companion_id, 'body', m.body, 'action', m.action,
      'status', m.status, 'failure', m.failure, 'createdAt', m.created_at) as item
    from companion_private.chat_messages m
    where m.chat_id = c.id and (p_before_at is null or (m.created_at, m.id) < (p_before_at, p_before_id))
    order by m.created_at desc, m.id desc limit 51) q;
  n := jsonb_array_length(items);
  if n > 50 then items := items - 50; end if;
  last_item := items->(jsonb_array_length(items) - 1);
  return jsonb_build_object(
    'chat', jsonb_build_object('id', c.id, 'ownerId', c.owner_id, 'title', c.title, 'direct', c.direct_companion_id is not null,
      'members', companion_private.chat_members_json(c.id)),
    'items', items,
    'next', case when n > 50 then jsonb_build_object('at', last_item->'createdAt', 'id', last_item->'id') end);
end $$;

-- As in 0092, and a 客服 stays within the credit limits.
create or replace function companion_admin.wallet_adjust(p_owner uuid, p_credits bigint, p_reason text, p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare w companion_private.wallets%rowtype; v_delta bigint; l companion_private.support_limits%rowtype; v_reason text := companion_private.admin_reason(p_reason);
begin
  if p_credits is null or p_credits = 0 or abs(p_credits) > 100000000 or p_request is null then
    raise exception using errcode='22023', message='credits must be a non-zero whole number';
  end if;
  if not exists(select 1 from public.owners where id = p_owner) then
    raise exception using errcode='P0001', message='owner not found';
  end if;
  -- A 客服 stays within the limits a 主管 set: per change, and in all their changes of the UTC day.
  if not companion_private.admin_supervisor() then
    perform pg_advisory_xact_lock(hashtextextended('credit-limit:' || session_user, 0));
    select * into l from companion_private.support_limits;
    if abs(p_credits) > l.credits_per_action or abs(p_credits) + coalesce((select sum(abs((x.detail->>'credits')::bigint))
        from companion_private.admin_log x where x.action = 'WALLET_ADJUST' and x.operator = session_user
          and x.created_at >= date_trunc('day', now() at time zone 'UTC') at time zone 'UTC'), 0) > l.credits_per_day then
      raise exception using errcode='55000', message='over the credit limit';
    end if;
  end if;
  w := companion_private.wallet_for(p_owner);
  v_delta := greatest(p_credits, -w.free_credits);
  if not companion_private.wallet_book(p_owner, 'ADJUST', p_request::text, v_delta, 0, null, null, null, v_reason) then
    raise exception using errcode='55000', message='this adjustment was already made';
  end if;
  perform companion_private.admin_note('WALLET_ADJUST', 'OWNER', p_owner::text, p_owner, v_reason,
    jsonb_build_object('credits', v_delta, 'before', w.free_credits));
  return jsonb_build_object('freeCredits', w.free_credits + v_delta, 'paidCredits', w.paid_credits);
end $$;

revoke all on function companion_private.admin_supervisor(), companion_private.admin_undo_guard(), companion_private.chat_access_json(companion_private.chat_access_requests),
  companion_admin.whoami(), companion_admin.chat_access_request(uuid, text), companion_admin.chat_access_decide(uuid, boolean, text),
  companion_admin.chat_access_list(), companion_admin.support_limits_set(integer, integer, integer, text) from public, anon, authenticated;
grant execute on function companion_admin.whoami(), companion_admin.chat_access_request(uuid, text), companion_admin.chat_access_decide(uuid, boolean, text),
  companion_admin.chat_access_list(), companion_admin.support_limits_set(integer, integer, integer, text) to companion_admin;
-- What a 客服 may call (every version of each name, but the old 3-argument wallet_adjust, which has no limit).
-- Not the log: it holds every chat read's reason and every operator's changes.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'companion_admin' and p.proname = any(array['reports', 'report_page', 'report_resolve', 'report_image_open', 'report_image_set', 'feedback', 'feedback_page', 'feedback_reply', 'feedback_close', 'pending', 'owners', 'owner_detail', 'owner_suspend', 'twin_suspend', 'content_remove', 'content_restore', 'chats', 'chat_read', 'wallet_adjust', 'whoami', 'chat_access_request', 'chat_access_list']) loop
    execute format('grant execute on function %s to companion_support', f);
  end loop;
end $$;
revoke execute on function companion_admin.wallet_adjust(uuid, bigint, text) from companion_support;

insert into companion_private.schema_migrations(name) values ('202611290096_support_role');

commit;
