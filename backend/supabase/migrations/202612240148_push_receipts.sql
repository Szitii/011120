begin;

-- What became of a notification (推送回执). "ok" to a sent message only means that Expo took it. Whether Apple
-- or Google took it from there, Expo tells about 15 minutes later when asked with the number it gave the
-- message (its ticket), and forgets after 24 hours. Not even that says the phone showed it: it may be off.
-- Until this, a phone that was gone, or credentials that had run out, went unnoticed.

-- Messages Expo took and has not told the end of. Gone with the phone, with its answer, or after a day.
create table companion_private.push_tickets (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{8,100}$'),
  owner_id uuid not null,
  installation_id text not null,
  -- The token it was sent to: the phone may have another one by the time the answer comes.
  token text not null,
  platform text not null check (platform in ('ios', 'android')),
  sent_at timestamptz not null default now(),
  check_at timestamptz not null default now() + interval '15 minutes',
  foreign key (owner_id, installation_id) references companion_private.push_devices(owner_id, installation_id) on delete cascade
);
create index push_tickets_check on companion_private.push_tickets(check_at);
create index push_tickets_device on companion_private.push_tickets(owner_id, installation_id);

-- How many, per day (UTC, the day it was sent) and platform; about nobody in particular.
-- SEND: what Expo said at once; RECEIPT: what it said later. OK, NONE (a day went by without an answer),
-- or Expo's own word for what went wrong.
create table companion_private.push_results (
  day date not null,
  platform text not null check (platform in ('ios', 'android')),
  stage text not null check (stage in ('SEND', 'RECEIPT')),
  result text not null check (result ~ '^[A-Za-z0-9_ ]{1,60}$'),
  n integer not null check (n > 0),
  primary key (day, platform, stage, result)
);
alter table companion_private.push_tickets enable row level security;
alter table companion_private.push_tickets force row level security;
alter table companion_private.push_results enable row level security;
alter table companion_private.push_results force row level security;
revoke all on companion_private.push_tickets, companion_private.push_results from public, anon, authenticated;

create function companion_private.push_count(p_day date, p_platform text, p_stage text, p_result text, p_n integer)
returns void language sql security definer set search_path='' as $$
  insert into companion_private.push_results as r (day, platform, stage, result, n)
    values (p_day, p_platform, p_stage, p_result, p_n)
    on conflict (day, platform, stage, result) do update set n = r.n + excluded.n
$$;

-- As in 0098, plus p_results: what Expo said to each message, [{token, id}] or [{token, error}]. The
-- server before this one calls it with two arguments, and may do so for a while yet.
drop function public.push_done(uuid[], text[]);
create function public.push_done(p_sent uuid[], p_dead text[], p_results jsonb default '[]')
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_sent integer; v_dead integer; r record;
begin
  -- Before the dead ones are forgotten: a result is counted for the platform of its phone. A notification
  -- must not go out a second time because counting failed, so whatever goes wrong here is let go.
  begin
    for r in select d.platform, case when x.error is null then 'OK' when x.error ~ '^[A-Za-z0-9_ ]{1,60}$' then x.error else 'unknown reason' end as result,
        count(*)::integer as n
      from jsonb_to_recordset(p_results) as x(token text, id text, error text)
      join companion_private.push_devices d on d.provider = 'EXPO' and d.token = x.token
      group by 1, 2 order by 1, 2
    loop
      perform companion_private.push_count((now() at time zone 'UTC')::date, r.platform, 'SEND', r.result, r.n);
    end loop;
  exception when others then
    raise warning 'push results not counted: %', sqlstate;
  end;
  delete from companion_private.push_outbox where id = any(coalesce(p_sent, '{}'));
  get diagnostics v_sent = row_count;
  delete from companion_private.push_devices where token = any(coalesce(p_dead, '{}'));
  get diagnostics v_dead = row_count;
  -- Last, and only for phones nobody is changing right now: this holds on to phones, and must not wait for
  -- one while it does. A phone that is signing out needs no receipt.
  begin
    insert into companion_private.push_tickets(id, owner_id, installation_id, token, platform)
      select x.id, d.owner_id, d.installation_id, d.token, d.platform
      from jsonb_to_recordset(p_results) as x(token text, id text, error text)
      join companion_private.push_devices d on d.provider = 'EXPO' and d.token = x.token
      where x.error is null and x.id ~ '^[A-Za-z0-9_-]{8,100}$'
      for key share of d skip locked
      on conflict (id) do nothing;
  exception when others then
    raise warning 'push tickets not kept: %', sqlstate;
  end;
  return jsonb_build_object('sent', v_sent, 'forgotten', v_dead);
end $$;

-- API server only: up to p_limit tickets to ask Expo about now ([id]). One it has no answer to yet comes
-- again half an hour later; after a day Expo has forgotten it, and it counts as NONE.
create function public.push_receipts_due(p_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; r record;
begin
  for r in with gone as (
      delete from companion_private.push_tickets where id in (
        select id from companion_private.push_tickets where sent_at < now() - interval '24 hours' for update skip locked) returning platform, sent_at)
    select (sent_at at time zone 'UTC')::date as day, platform, count(*)::integer as n from gone group by 1, 2 order by 1, 2
  loop
    perform companion_private.push_count(r.day, r.platform, 'RECEIPT', 'NONE', r.n);
  end loop;
  with due as (
    select t.id from companion_private.push_tickets t where t.check_at <= now()
    order by t.check_at, t.id limit greatest(0, least(coalesce(p_limit, 0), 1000)) for update skip locked),
  taken as (
    update companion_private.push_tickets t set check_at = now() + interval '30 minutes' from due where t.id = due.id returning t.id)
  select coalesce(jsonb_agg(id order by id), '[]') into result from taken;
  return result;
end $$;

-- API server only: Expo's answers, [{id}] (Apple or Google took it) or [{id, error}]. A phone they no longer
-- know is forgotten, unless it registered again after the message was sent. {settled, forgotten}: how many.
create function public.push_receipts_done(p_receipts jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_settled jsonb; v_forgotten integer; r record;
begin
  -- The phones first, as when one signs out: its tickets go with it. One that somebody is changing right now is
  -- left for the next time (half an hour later), so this never waits for a phone while it holds others. The lock
  -- lets push_done add tickets for the same phones meanwhile.
  with answers as (
    select distinct on (x.id) x.id, x.error from jsonb_to_recordset(p_receipts) as x(id text, error text) order by x.id),
  held as (
    select k.id from companion_private.push_tickets k join answers a on a.id = k.id
      join companion_private.push_devices d on d.owner_id = k.owner_id and d.installation_id = k.installation_id
      for no key update of d skip locked),
  settled as (
    delete from companion_private.push_tickets k using held, answers a where k.id = held.id and a.id = k.id
      returning k.owner_id, k.installation_id, k.token, k.platform, k.sent_at, a.error)
  select coalesce(jsonb_agg(to_jsonb(s)), '[]') into v_settled from settled s;
  -- In one order, so two servers do not wait for each other's counts.
  for r in select (s.sent_at at time zone 'UTC')::date as day, s.platform,
      case when s.error is null then 'OK' when s.error ~ '^[A-Za-z0-9_ ]{1,60}$' then s.error else 'unknown reason' end as result, count(*)::integer as n
    from jsonb_to_recordset(v_settled) as s(platform text, sent_at timestamptz, error text) group by 1, 2, 3 order by 1, 2, 3
  loop
    perform companion_private.push_count(r.day, r.platform, 'RECEIPT', r.result, r.n);
  end loop;
  -- After all of them are counted: the other tickets of a phone go with it.
  delete from companion_private.push_devices d using (
      select s.owner_id, s.installation_id, s.token, max(s.sent_at) as sent_at
      from jsonb_to_recordset(v_settled) as s(owner_id uuid, installation_id text, token text, sent_at timestamptz, error text)
      where s.error = 'DeviceNotRegistered' group by 1, 2, 3) x
    where d.owner_id = x.owner_id and d.installation_id = x.installation_id and d.token = x.token and d.updated_at <= x.sent_at;
  get diagnostics v_forgotten = row_count;
  return jsonb_build_object('settled', jsonb_array_length(v_settled), 'forgotten', v_forgotten);
end $$;

-- For the console's 系统 page: the last 7 days, how many wait for Expo's answer, and the phones that are registered.
create function companion_admin.push_results()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'on', companion_private.feature_on('PUSH'),
    'phones', (select count(*) from companion_private.push_devices),
    'waiting', (select count(*) from companion_private.push_tickets),
    'results', (select coalesce(jsonb_agg(jsonb_build_object('platform', q.platform, 'stage', q.stage, 'result', q.result, 'n', q.n)
        order by q.platform, q.stage, q.result), '[]')
      from (select platform, stage, result, sum(n) as n from companion_private.push_results
        where day > (now() at time zone 'UTC')::date - 7 group by 1, 2, 3) q))
$$;

revoke all on function companion_private.push_count(date, text, text, text, integer), public.push_done(uuid[], text[], jsonb),
  public.push_receipts_due(integer), public.push_receipts_done(jsonb), companion_admin.push_results() from public, anon, authenticated;
grant execute on function public.push_done(uuid[], text[], jsonb), public.push_receipts_due(integer), public.push_receipts_done(jsonb) to companion_api;
grant execute on function companion_admin.push_results() to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612240148_push_receipts');
commit;
