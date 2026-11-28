begin;

-- #140: telling people what the operators did, letting a suspended person appeal, and a lighter console.
--
-- 1. Notices. When an operator suspends an Owner or a Companion's community account, removes a post
--    or a comment, or hides an image, the Owner gets a 意见反馈 thread that the team started
--    (kind NOTICE): what was done, to what, and the operator's reason. Who reported it is never said.
--    The Owner can answer in the thread: that is the appeal, and it puts the thread in the operators'
--    queue like any feedback. Written by a trigger on the console's log, so every way of doing it
--    (a report closed with that outcome, or the action on its own) sends exactly one notice.
-- 2. A suspended Owner can still read and write their feedback threads (and so appeal), and the API
--    can tell them why they are refused (owner_standing). Nothing else opens to them.
-- 3. For the console: one light count of what is waiting (pending), and pages of reports and feedback
--    with a cursor, a filter, and one item by id.

alter table companion_private.feedback add column kind text not null default 'FEEDBACK' check (kind in ('FEEDBACK', 'NOTICE'));

-- The Owner of the sign-in, active or suspended: feedback is the one thing a suspended Owner may use.
create function companion_private.feedback_owner()
returns uuid language plpgsql stable security definer set search_path='' as $$
declare o uuid;
begin
  select id into o from public.owners where auth_user_id = (select auth.uid()) and status in ('ACTIVE', 'SUSPENDED');
  if o is null then raise exception using errcode='42501', message='authentication required'; end if;
  return o;
end $$;

-- As in 0068, plus `kind`: FEEDBACK (the Owner wrote first) or NOTICE (the team wrote first).
create or replace function companion_private.feedback_json(p_feedback uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', f.id, 'kind', f.kind, 'status', f.status, 'createdAt', f.created_at, 'updatedAt', f.updated_at,
    'unread', exists(select 1 from companion_private.feedback_messages m
      where m.feedback_id = f.id and m.author = 'TEAM' and m.created_at > f.owner_read_at),
    'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'body', m.body, 'createdAt', m.created_at)
      order by m.created_at, m.id) from companion_private.feedback_messages m where m.feedback_id = f.id))
  from companion_private.feedback f where f.id = p_feedback
$$;

-- As in 0068, for an active or a suspended Owner.
create or replace function public.feedback_list()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner();
begin
  return jsonb_build_object('items', coalesce((select jsonb_agg(companion_private.feedback_json(q.id) order by q.updated_at desc, q.id desc)
    from (select id, updated_at from companion_private.feedback where owner_id = o order by updated_at desc, id desc limit 50) q), '[]'));
end $$;

create or replace function public.feedback_send(p_body text, p_app_version text, p_platform text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner(); v_body text := companion_private.feedback_body(p_body); f uuid; first text;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' then raise exception using errcode='22023', message='invalid feedback'; end if;
  perform 1 from public.owners where id = o for no key update;
  select id into f from companion_private.feedback where owner_id = o and key_hash = p_key;
  if found then
    select body into first from companion_private.feedback_messages where feedback_id = f order by created_at, id limit 1;
    if first <> v_body then raise exception using errcode='23505', message='idempotency conflict'; end if;
    return companion_private.feedback_json(f);
  end if;
  perform companion_private.feedback_room(o);
  insert into companion_private.feedback(owner_id, app_version, platform, key_hash)
    values (o, nullif(btrim(p_app_version), ''), p_platform, p_key) returning id into f;
  insert into companion_private.feedback_messages(feedback_id, author, body) values (f, 'OWNER', v_body);
  return companion_private.feedback_json(f);
end $$;

create or replace function public.feedback_add(p_feedback uuid, p_body text, p_key text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner(); v_body text := companion_private.feedback_body(p_body); m companion_private.feedback_messages%rowtype;
begin
  if p_key is null or p_key !~ '^[a-f0-9]{64}$' then raise exception using errcode='22023', message='invalid feedback'; end if;
  perform 1 from companion_private.feedback where id = p_feedback and owner_id = o for update;
  if not found then raise exception using errcode='P0001', message='feedback not found'; end if;
  select * into m from companion_private.feedback_messages where feedback_id = p_feedback and key_hash = p_key;
  if found then
    if m.body <> v_body then raise exception using errcode='23505', message='idempotency conflict'; end if;
    return companion_private.feedback_json(p_feedback);
  end if;
  perform companion_private.feedback_room(o);
  insert into companion_private.feedback_messages(feedback_id, author, body, key_hash) values (p_feedback, 'OWNER', v_body, p_key);
  -- Writing in the thread means the Owner has read it.
  update companion_private.feedback set status = 'OPEN', updated_at = now(), owner_read_at = now() where id = p_feedback;
  return companion_private.feedback_json(p_feedback);
end $$;

create or replace function public.feedback_read(p_feedback uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.feedback_owner();
begin
  update companion_private.feedback set owner_read_at = now() where id = p_feedback and owner_id = o;
  if not found then raise exception using errcode='P0001', message='feedback not found'; end if;
  return companion_private.feedback_json(p_feedback);
end $$;

-- Why the signed-in account is refused: {ownerId, status: "SUSPENDED", since, reason} for a suspended
-- Owner (the reason the operator gave), null otherwise. The API server shows the last three.
create function public.owner_standing()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ownerId', o.id, 'status', o.status, 'since', coalesce(l.created_at, o.updated_at), 'reason', l.reason)
  from public.owners o
  left join lateral (select x.created_at, x.reason from companion_private.admin_log x where x.action = 'SUSPEND_OWNER' and x.owner_id = o.id
    order by x.id desc limit 1) l on true
  where o.auth_user_id = (select auth.uid()) and o.status = 'SUSPENDED'
$$;

-- What an operator did, in the words the Owner gets; null for what tells nobody.
create function companion_private.penalty_text(l companion_private.admin_log)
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
    when 'REMOVE_IMAGE' then '你（或你的家机）的一条帖子里有一张图片已被隐藏，帖子的文字和其它图片不受影响。'
  end
$$;

create function companion_private.penalty_notice()
returns trigger language plpgsql security definer set search_path='' as $$
declare v_text text := companion_private.penalty_text(new); f uuid;
begin
  if v_text is null or new.owner_id is null or not exists(select 1 from public.owners where id = new.owner_id and status <> 'DELETED') then return null; end if;
  insert into companion_private.feedback(owner_id, kind, status, key_hash, owner_read_at)
    values (new.owner_id, 'NOTICE', 'CLOSED', encode(sha256(convert_to('notice:' || new.id, 'UTF8')), 'hex'), now() - interval '1 second')
    returning id into f;
  insert into companion_private.feedback_messages(feedback_id, author, operator, body)
    values (f, 'TEAM', new.operator, v_text || E'\n原因：' || new.reason || E'\n如果你觉得处理有误，可以直接在这里回复申诉，我们会再看一次。');
  return null;
end $$;
create trigger admin_log_penalty_notice after insert on companion_private.admin_log
  for each row execute function companion_private.penalty_notice();

-- ---------- the console ----------

-- What waits, counted without reading the queues: open reports, and open feedback whose last word is the Owner's.
create function companion_admin.pending()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'reports', (select count(*) from companion_private.community_reports where status = 'SUBMITTED'),
    'feedback', (select count(*) from companion_private.feedback f where f.status = 'OPEN'
      and (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
        order by m.created_at desc, m.id desc limit 1) = 'OWNER'))
$$;

-- One report as the console shows it (as in 0091's companion_admin.reports).
create function companion_private.admin_report_json(r companion_private.community_reports)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('id', r.id, 'createdAt', r.created_at, 'reason', r.reason, 'details', r.details,
          'targetType', r.target_type, 'targetId', r.target_id, 'evidence', r.evidence, 'status', r.status,
          'resolution', r.resolution, 'note', r.review_note, 'reviewedBy', r.reviewed_by, 'reviewedAt', r.reviewed_at,
          'reporter', companion_private.admin_actor_json(r.actor_id),
          'target', companion_private.admin_actor_json(r.target_actor_id),
          -- Whether the reported post or comment can still be seen (null for a reported account).
          'live', case r.target_type
            when 'POST' then exists(select 1 from public.community_posts p where p.id = r.target_id and p.deleted_at is null)
            when 'COMMENT' then exists(select 1 from public.community_comments c where c.id = r.target_id and c.deleted_at is null) end,
          'others', (select count(*) from companion_private.community_reports x where x.target_type = r.target_type
            and x.target_id = r.target_id and x.status = 'SUBMITTED' and x.id <> r.id),
          'media', companion_private.report_media_json(r.id))
$$;

-- A page of 50 reports: open ones oldest first, closed ones most recently closed first. The cursor
-- is the last item's (createdAt or reviewedAt, id); `next` is null on the last page. With p_one, only
-- that report (a link to one report), whatever its status.
create function companion_admin.report_page(p_status text, p_at timestamptz default null, p_id uuid default null, p_one uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with page as (
    select r.id, case when r.status = 'SUBMITTED' then r.created_at else r.reviewed_at end as at,
      row_number() over (order by case when p_status = 'SUBMITTED' then r.created_at end, case when p_status = 'SUBMITTED' then r.id end,
        r.reviewed_at desc, r.id desc) as n
    from companion_private.community_reports r
    where (p_one is not null and r.id = p_one)
      or (p_one is null and r.status = p_status and (p_at is null or case when p_status = 'SUBMITTED'
        then (r.created_at, r.id) > (p_at, p_id) else (r.reviewed_at, r.id) < (p_at, p_id) end))
    order by n limit 51)
  select jsonb_build_object('pending', (select count(*) from companion_private.community_reports where status = 'SUBMITTED'),
    'items', coalesce((select jsonb_agg(companion_private.admin_report_json(r) order by p.n)
      from page p join companion_private.community_reports r on r.id = p.id where p.n <= 50), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$$;

-- A page of 50 feedback threads with the given status, most recently active first; p_waiting: only
-- those whose last word is the Owner's. The cursor is the last item's (updatedAt, id). With p_one,
-- only that thread.
create function companion_admin.feedback_page(p_status text, p_waiting boolean default false, p_at timestamptz default null,
  p_id uuid default null, p_one uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
  with w as (
    select f.id, f.updated_at, (select m.author from companion_private.feedback_messages m where m.feedback_id = f.id
      order by m.created_at desc, m.id desc limit 1) = 'OWNER' as waiting
    from companion_private.feedback f
    where (p_one is not null and f.id = p_one)
      or (p_one is null and f.status = p_status and (p_at is null or (f.updated_at, f.id) < (p_at, p_id)))),
  page as (
    select w.id, w.updated_at as at, w.waiting, row_number() over (order by w.updated_at desc, w.id desc) as n
    from w where p_one is not null or not coalesce(p_waiting, false) or w.waiting
    order by n limit 51),
  t as (select f.*, p.waiting, p.n from page p join companion_private.feedback f on f.id = p.id where p.n <= 50)
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', t.kind, 'status', t.status, 'waiting', t.waiting, 'appVersion', t.app_version, 'platform', t.platform,
          'createdAt', t.created_at, 'updatedAt', t.updated_at,
          'owner', (select jsonb_build_object('id', o.id, 'email', u.email, 'displayName', o.display_name, 'status', o.status)
            from public.owners o join auth.users u on u.id = o.auth_user_id where o.id = t.owner_id),
          'messages', (select jsonb_agg(jsonb_build_object('id', m.id, 'author', m.author, 'operator', m.operator, 'body', m.body,
              'createdAt', m.created_at) order by m.created_at, m.id)
            from companion_private.feedback_messages m where m.feedback_id = t.id)) order by t.n) from t), '[]'),
    'next', (select jsonb_build_object('at', x.at, 'id', x.id) from page x where x.n = 50 and exists(select 1 from page y where y.n = 51)))
$$;

revoke all on function companion_private.feedback_owner(), companion_private.penalty_text(companion_private.admin_log),
  companion_private.penalty_notice(), companion_private.admin_report_json(companion_private.community_reports),
  public.owner_standing(), companion_admin.pending(), companion_admin.report_page(text, timestamptz, uuid, uuid),
  companion_admin.feedback_page(text, boolean, timestamptz, uuid, uuid) from public, anon, authenticated;
grant execute on function public.owner_standing() to authenticated;
grant execute on function companion_admin.pending(), companion_admin.report_page(text, timestamptz, uuid, uuid),
  companion_admin.feedback_page(text, boolean, timestamptz, uuid, uuid) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202611290095_moderation_notices');

commit;
