begin;

-- What goes wrong where nobody of the team sees it.
--
--  * app_errors: a crash or an unexpected error of the app on somebody's phone (POST /v0/app-errors).
--    The API server cuts the texts and masks private details (backend/src/errors/report.ts) and works
--    out which reports are the same error; only it may call app_error_add. At most 30 a day per Owner,
--    more are dropped.
--  * server_faults: how often the API server itself answered "something is broken" and how often a job
--    in the background failed, one line a day and kind. It counts them and hands them in every minute.
--
-- Both are kept 30 days: whoever adds one deletes what is older. The console shows both to 主管 and
-- 客服 (app_errors), without saying whose phone it was: only how many people.

create table companion_private.app_errors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.owners(id) on delete cascade,
  -- The same error has the same hash.
  group_hash text not null check (group_hash ~ '^[a-f0-9]{64}$'),
  fatal boolean not null,
  message text not null check (char_length(message) between 1 and 500),
  stack text check (char_length(stack) between 1 and 8000),
  screen text check (char_length(screen) between 1 and 60),
  app_version text check (char_length(app_version) between 1 and 40),
  platform text not null check (platform in ('IOS', 'ANDROID', 'WEB')),
  os_version text check (char_length(os_version) between 1 and 40),
  -- When it happened: a crash is sent the next time the app opens.
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- An app that did not hear the answer sends the report again.
  unique (owner_id, group_hash, occurred_at)
);
create index app_errors_owner on companion_private.app_errors(owner_id, created_at desc);
create index app_errors_created on companion_private.app_errors(created_at);

create table companion_private.server_faults (
  day date not null,
  source text not null check (source in ('API', 'BACKGROUND')),
  what text not null check (char_length(what) between 1 and 300),
  times integer not null check (times > 0),
  last_at timestamptz not null,
  primary key (day, source, what)
);

alter table companion_private.app_errors enable row level security;
alter table companion_private.app_errors force row level security;
alter table companion_private.server_faults enable row level security;
alter table companion_private.server_faults force row level security;
revoke all on companion_private.app_errors, companion_private.server_faults from public, anon, authenticated;

-- Server only: one report of the signed-in Owner's app. false: this is the 31st of the last 24 hours, or
-- a later one, and was dropped. A report sent again counts once. The phone's clock is believed as far as
-- the last 30 days.
create function public.app_error_add(p_group text, p_fatal boolean, p_message text, p_stack text, p_screen text,
  p_app_version text, p_platform text, p_os_version text, p_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
  v_at timestamptz := greatest(least(coalesce(p_at, now()), now()), now() - interval '30 days');
begin
  delete from companion_private.app_errors where created_at < now() - interval '30 days';
  -- One at a time per Owner, so that reports sent together cannot pass the limit together.
  perform 1 from public.owners where id = o for no key update;
  if exists(select 1 from companion_private.app_errors where owner_id = o and group_hash = p_group and occurred_at = v_at) then
    return true;
  end if;
  if (select count(*) from companion_private.app_errors where owner_id = o and created_at > now() - interval '1 day') >= 30 then
    return false;
  end if;
  insert into companion_private.app_errors(owner_id, group_hash, fatal, message, stack, screen, app_version, platform, os_version, occurred_at)
    values (o, p_group, p_fatal, p_message, p_stack, p_screen, p_app_version, p_platform, p_os_version, v_at);
  return true;
end $$;

-- Server only: faults counted since the last call, [{source, what, times}].
create function public.server_faults_add(p_faults jsonb)
returns void language sql security definer set search_path='' as $$
  delete from companion_private.server_faults where day < current_date - 30;
  insert into companion_private.server_faults as f (day, source, what, times, last_at)
    select current_date, x.source, x.what, sum(x.times)::integer, now()
    from jsonb_to_recordset(p_faults) as x(source text, what text, times integer) group by x.source, x.what
  on conflict (day, source, what) do update set times = f.times + excluded.times, last_at = excluded.last_at;
$$;

-- Console (主管 and 客服): the errors of the last 30 days, the ones that reached most people first (100 at
-- most), each with its newest report's words; and the server's own faults, newest first (100 at most).
create function companion_admin.app_errors()
returns jsonb language sql stable security definer set search_path='' as $$
  with recent as (select * from companion_private.app_errors where created_at > now() - interval '30 days'),
  grouped as (
    select group_hash, count(*) as reports, count(*) filter (where fatal) as fatal, count(distinct owner_id) as people,
      min(occurred_at) as first_at, max(occurred_at) as last_at,
      array_agg(distinct app_version) filter (where app_version is not null) as versions,
      array_agg(distinct platform) as platforms, array_agg(distinct screen) filter (where screen is not null) as screens
    from recent group by group_hash),
  shown as (select * from grouped order by people desc, reports desc, last_at desc, group_hash limit 100),
  faults as (select source, what, sum(times) as times, min(day) as first_day, max(last_at) as last_at
    from companion_private.server_faults where day >= current_date - 30 group by source, what order by max(last_at) desc, what limit 100)
  select jsonb_build_object(
    'reports', (select count(*) from recent), 'people', (select count(distinct owner_id) from recent), 'kinds', (select count(*) from grouped),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', s.group_hash, 'message', n.message, 'stack', n.stack, 'osVersion', n.os_version,
        'reports', s.reports, 'fatal', s.fatal, 'people', s.people, 'firstAt', s.first_at, 'lastAt', s.last_at,
        'versions', coalesce(to_jsonb(s.versions), '[]'), 'platforms', to_jsonb(s.platforms), 'screens', coalesce(to_jsonb(s.screens), '[]'))
        order by s.people desc, s.reports desc, s.last_at desc, s.group_hash)
      from shown s cross join lateral (select r.message, r.stack, r.os_version from recent r where r.group_hash = s.group_hash
        order by r.occurred_at desc, r.id limit 1) n), '[]'),
    'faults', coalesce((select jsonb_agg(jsonb_build_object('source', f.source, 'what', f.what, 'times', f.times,
        'firstDay', f.first_day, 'lastAt', f.last_at) order by f.last_at desc, f.what) from faults f), '[]'))
$$;

revoke all on function public.app_error_add(text, boolean, text, text, text, text, text, text, timestamptz),
  public.server_faults_add(jsonb), companion_admin.app_errors() from public, anon, authenticated;
grant execute on function public.app_error_add(text, boolean, text, text, text, text, text, text, timestamptz),
  public.server_faults_add(jsonb) to companion_api;
grant execute on function companion_admin.app_errors() to companion_admin, companion_support;

insert into companion_private.schema_migrations(name) values ('202612230141_app_errors');
commit;
