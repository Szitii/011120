begin;

-- The papers an Owner agrees to, what an Owner declares before making a 分身, and what becomes of a
-- closed account.
--
-- 1. Papers (contracts/legal.ts): who agreed to which version of the user agreement, the privacy
--    policy and the consent for sensitive information, and when. The versions in force are in the
--    server's code, so the server passes them in. With the switch LEGAL_REQUIRED on, an Owner who has
--    not agreed to all of them is refused (owner_legal_gate, asked with every request), and nothing is
--    written for them in the background (due_let_in).
-- 2. 分身 (a Companion made from a chat with a real person): made only while CHAT_LOG_TWIN is on, only
--    with a declaration that is kept (time, version of the statement, import), and never part of the
--    public community. Ones that had an account there have it suspended here, with a notice to their
--    Owner; the private side is untouched.
-- 3. Closed accounts: closed_account_policy.keep_days after closing (the Owner is told the day, and it
--    stands), and only while the switch CLOSED_ACCOUNT_PURGE is on, what the Owner and their Companions
--    wrote and what was kept about them is deleted (account_purge_step). See there for what stays,
--    without content, and why.
-- 4. A birth date under 18 is kept while adults-only is on, so another date cannot simply be tried.
-- 5. A shared post says whether everyone may read it, for the models an Owner connects themselves.
-- 6. Deleting a Companion empties its persona and its public profile, every version, and deletes its uploaded
--    avatar. While a Companion lives, earlier versions of the two are kept.

-- The purge deletes the sign-in as this function's owner, whoever runs this migration.
do $$ begin
  if not has_table_privilege(current_user, 'auth.users', 'DELETE')
    or not (select rolsuper or rolbypassrls from pg_catalog.pg_roles where rolname = current_user) then
    raise exception 'this migration must be run by a role that can delete rows of auth.users';
  end if;
end $$;

-- ---------- 1. papers ----------

create table companion_private.legal_acceptances (
  owner_id uuid not null references public.owners(id) on delete cascade,
  document text not null check (document in ('TERMS', 'PRIVACY', 'SENSITIVE_DATA')),
  version integer not null check (version between 1 and 1000000),
  accepted_at timestamptz not null default now(),
  primary key (owner_id, document, version)
);
alter table companion_private.legal_acceptances enable row level security;
alter table companion_private.legal_acceptances force row level security;

-- `p_versions` is what the server has in force: {"TERMS": 1, "PRIVACY": 1, ...}.
create function companion_private.legal_json(p_owner uuid, p_versions jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('required', companion_private.feature_on('LEGAL_REQUIRED'),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('key', v.key, 'version', v.value::integer,
        'acceptedVersion', a.version, 'acceptedAt', a.accepted_at) order by v.n)
      from (select key, value, row_number() over (order by array_position(array['TERMS', 'PRIVACY', 'SENSITIVE_DATA'], key)) as n
        from jsonb_each_text(p_versions)) v
      left join lateral (select x.version, x.accepted_at from companion_private.legal_acceptances x
        where x.owner_id = p_owner and x.document = v.key order by x.version desc limit 1) a on true), '[]'))
$$;

create function public.legal_status(p_versions jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select companion_private.legal_json(companion_private.chat_owner(), p_versions)
$$;

create function public.legal_accept(p_versions jsonb, p_accepted jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner();
begin
  if exists(select 1 from jsonb_each_text(p_accepted) a where (p_versions->>a.key) is distinct from a.value) then
    raise exception using errcode='55000', message='legal documents outdated';
  end if;
  insert into companion_private.legal_acceptances(owner_id, document, version)
    select o, a.key, a.value::integer from jsonb_each_text(p_accepted) a on conflict do nothing;
  return companion_private.legal_json(o, p_versions);
end $$;

-- Whether the signed-in Owner still has to agree to something in force (false while the switch is off).
-- Not declared stable: it is asked in the statement that creates a new Owner, and must see them.
create function public.owner_legal_gate(p_versions jsonb)
returns boolean language sql security definer set search_path='' as $$
  select companion_private.feature_on('LEGAL_REQUIRED') and exists(select 1 from public.owners o, jsonb_each_text(p_versions) v
    where o.auth_user_id = (select auth.uid()) and o.status = 'ACTIVE'
      and not exists(select 1 from companion_private.legal_acceptances a
        where a.owner_id = o.id and a.document = v.key and a.version >= v.value::integer))
$$;

-- An agent key is refused for what its Owner is refused for (agent_key_session of 0138), the papers included.
create function public.agent_key_session(p_token_hash text, p_versions jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare k jsonb := public.agent_key_session(p_token_hash);
begin
  -- That one leaves the Owner as the one asking until this transaction ends.
  if k is null or k ? 'standing' then return k; end if;
  return k || jsonb_build_object('legalGate', public.owner_legal_gate(p_versions));
end $$;

-- Background writing (diary, posts, messages of its own) sends the private chat to a model, so it is only
-- done for an Owner whom neither gate keeps out: of `p_due` (what diary_due and the like answer, the most
-- urgent first), the first `p_limit` of those. The gates are asked as each Owner; that ends with the call.
create function public.due_let_in(p_due jsonb, p_versions jsonb, p_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d jsonb; v_in jsonb := '[]';
begin
  for d in select value from jsonb_array_elements(p_due) with ordinality q(value, n) order by n loop
    exit when jsonb_array_length(v_in) >= p_limit;
    perform pg_catalog.set_config('request.jwt.claim.sub', d->>'subject', true);
    if public.owner_age_gate() is null and not public.owner_legal_gate(p_versions) then v_in := v_in || jsonb_build_array(d); end if;
  end loop;
  perform pg_catalog.set_config('request.jwt.claim.sub', '', true);
  return v_in;
end $$;

create function companion_admin.legal(p_versions jsonb)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('required', companion_private.feature_on('LEGAL_REQUIRED'),
    'owners', (select count(*) from public.owners where status = 'ACTIVE'),
    'accepted', coalesce((select jsonb_object_agg(v.key, (select count(distinct a.owner_id)
        from companion_private.legal_acceptances a join public.owners o on o.id = a.owner_id and o.status = 'ACTIVE'
        where a.document = v.key and a.version >= v.value::integer)) from jsonb_each_text(p_versions) v), '{}'))
$$;

-- ---------- 2. 分身 ----------

-- What the Owner declared when they uploaded the chat. The import goes with the account, this stays
-- as proof that it was asked for, so there is no foreign key between the two.
create table companion_private.chat_log_consents (
  import_id uuid primary key,
  owner_id uuid not null references public.owners(id) on delete cascade,
  statement_version integer not null check (statement_version between 1 and 1000000),
  consented_at timestamptz not null default now()
);
create index chat_log_consents_owner on companion_private.chat_log_consents(owner_id);
alter table companion_private.chat_log_consents enable row level security;
alter table companion_private.chat_log_consents force row level security;

-- An import made from a chat export carries this parser (backend/src/chat-log/twin.ts).
create function companion_private.companion_is_twin(p_companion uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from companion_private.companion_imports i
    where i.companion_id = p_companion and i.status = 'APPROVED' and i.parser_version like 'chat-log/%')
$$;

-- create_companion_import for a chat export: the switch, and the declaration kept with the import.
create function public.create_twin_import(p_statement_version integer, p_raw_payload text, p_original_sha256 text, p_byte_length integer,
  p_parser_version text, p_policy_version text, p_source_format text, p_draft jsonb, p_findings jsonb, p_idempotency_key_hash text, p_request_hash text)
returns table(payload jsonb) language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); v jsonb;
begin
  if not companion_private.feature_on('CHAT_LOG_TWIN') then raise exception using errcode='55000', message='feature off'; end if;
  select c.payload into v from public.create_companion_import(p_raw_payload, p_original_sha256, p_byte_length, p_parser_version,
    p_policy_version, p_source_format, p_draft, p_findings, p_idempotency_key_hash, p_request_hash) c;
  insert into companion_private.chat_log_consents(import_id, owner_id, statement_version)
    values ((v->>'id')::uuid, o, p_statement_version) on conflict (import_id) do nothing;
  return query select v;
end $$;

-- However it is approved, a review of a chat export becomes a Companion only under the same two
-- conditions, and never one that has an account in the community.
create function companion_private.twin_approval_guard()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if not companion_private.feature_on('CHAT_LOG_TWIN') then raise exception using errcode='55000', message='feature off'; end if;
  if not exists(select 1 from companion_private.chat_log_consents where import_id = new.id) then
    raise exception using errcode='55000', message='twin consent missing';
  end if;
  if exists(select 1 from public.social_twins where companion_id = new.companion_id) then
    raise exception using errcode='55000', message='twin stays private';
  end if;
  return new;
end $$;
create trigger companion_imports_twin_guard before update of status on companion_private.companion_imports
  for each row when (new.status = 'APPROVED' and old.status <> 'APPROVED' and new.parser_version like 'chat-log/%')
  execute function companion_private.twin_approval_guard();

create function companion_private.twin_stays_private()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if companion_private.companion_is_twin(new.companion_id) then
    raise exception using errcode='55000', message='twin stays private';
  end if;
  return new;
end $$;
create trigger social_twins_stay_private before insert on public.social_twins
  for each row execute function companion_private.twin_stays_private();

-- The ones there are: like an operator's 停用家机的社区账号. The log row sends the Owner the notice
-- (penalty_notice, 0095), and a 主管 can put the account back. Not one whose Companion is deleted: its
-- account is hidden from everybody already, and its Owner need not hear of it again.
do $$
declare t record;
begin
  for t in update public.social_twins s set status = 'SUSPENDED', updated_at = now()
    where s.status <> 'SUSPENDED' and companion_private.companion_is_twin(s.companion_id)
      and exists(select 1 from public.companions c where c.id = s.companion_id and c.status <> 'DELETED') returning s.id, s.owner_id loop
    perform companion_private.admin_note('SUSPEND_TWIN', 'SOCIAL_TWIN', t.id::text, t.owner_id,
      '这个家机是照着一个真人的聊天记录做的。为了不让那个人被冒充，这样的家机不再有社区账号。');
  end loop;
end $$;

-- ---------- 3. closed accounts ----------

create table companion_private.closed_account_policy (
  singleton boolean primary key default true check (singleton),
  -- For accounts closed from now on, and for ones closed without having been told a day.
  keep_days integer not null default 30 check (keep_days between 1 and 3650),
  updated_at timestamptz not null default now()
);
insert into companion_private.closed_account_policy default values;
alter table companion_private.closed_account_policy enable row level security;
alter table companion_private.closed_account_policy force row level security;

-- The day account_close told the Owner their content goes. It stands whatever the operators set later.
alter table public.owners add column purge_promised timestamptz;

-- An account whose content is being deleted, or is gone (finished_at). `counts`: rows deleted or
-- emptied, by table; never what was in them.
create table companion_private.account_purges (
  owner_id uuid primary key references public.owners(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  -- Reports about the account keep their evidence for a while longer; set once none is left.
  evidence_cleared_at timestamptz,
  counts jsonb not null default '{}'
);
alter table companion_private.account_purges enable row level security;
alter table companion_private.account_purges force row level security;

-- Files of deleted accounts still in Storage, and avatars of Companions deleted before this migration.
-- Deleting a row of storage.objects would leave the file itself behind, so the API server asks Storage to
-- delete them, signed in as a cleaner (a sign-in that is no Owner's) for whom the database opens a few at a
-- time: the way reported images are read (0091).
create table companion_private.media_trash (
  object_name text primary key,
  queued_at timestamptz not null default now(),
  opened_to uuid,
  opened_until timestamptz
);
alter table companion_private.media_trash enable row level security;
alter table companion_private.media_trash force row level security;

create function public.media_trash_open(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from companion_private.media_trash t
    where t.object_name = p_name and t.opened_to = (select auth.uid()) and t.opened_until > now())
$$;
create policy media_trash_read on storage.objects for select to authenticated
  using (bucket_id = 'media' and public.media_trash_open(name));
create policy media_trash_delete on storage.objects for delete to authenticated
  using (bucket_id = 'media' and public.media_trash_open(name));

-- The next files for the cleaner to delete, opened to it for 10 minutes. An image a report still holds
-- (90 days, 0091) waits.
create function public.media_trash_claim(p_cleaner uuid, p_limit integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_names text[];
begin
  if p_cleaner is null or not exists(select 1 from auth.users u where u.id = p_cleaner)
      or exists(select 1 from public.owners o where o.auth_user_id = p_cleaner) then
    raise exception using errcode='22023', message='the media cleaner must be a sign-in that is no account in the app';
  end if;
  with due as (select t.object_name from companion_private.media_trash t
      where not exists(select 1 from companion_private.report_media h where h.object_name = t.object_name and h.held_until > now())
        and (t.opened_until is null or t.opened_until < now())
      order by t.queued_at, t.object_name limit greatest(1, least(p_limit, 500)) for update skip locked),
    opened as (update companion_private.media_trash t set opened_to = p_cleaner, opened_until = now() + interval '10 minutes'
      from due where t.object_name = due.object_name returning t.object_name)
  select array_agg(object_name) into v_names from opened;
  return coalesce(to_jsonb(v_names), '[]');
end $$;

-- Forgets the files that are really gone; one Storage did not delete stays for the next round.
create function public.media_trash_done(p_names text[])
returns integer language sql security definer set search_path='' as $$
  with gone as (delete from companion_private.media_trash t where t.object_name = any(p_names)
    and not exists(select 1 from storage.objects f where f.bucket_id = 'media' and f.name = t.object_name) returning 1)
  select count(*)::integer from gone
$$;

-- Voices made for Owners who have closed their account (marked REMOVED then, 0133): still to be
-- deleted at the provider. Not tied to the purge: a voice is not something to keep on file.
create function public.closed_voices()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'provider', v.provider, 'providerVoice', v.provider_voice)), '[]')
  from (select x.* from companion_private.owner_voices x join public.owners o on o.id = x.owner_id
    where o.status = 'DELETED' and x.status = 'REMOVED' order by x.removed_at limit 20) v
$$;
create function public.closed_voice_forgotten(p_id text)
returns void language sql security definer set search_path='' as $$
  delete from companion_private.owner_voices v using public.owners o
    where v.id = p_id and o.id = v.owner_id and o.status = 'DELETED' and v.status = 'REMOVED'
$$;

-- The day a closed account's content goes, whether deletion is on or not.
create function companion_private.purge_day(o public.owners)
returns timestamptz language sql stable security definer set search_path='' as $$
  select coalesce(o.purge_promised, coalesce(o.closed_at, o.updated_at) + make_interval(days => p.keep_days))
  from companion_private.closed_account_policy p
$$;
-- The same, null while the operators have not turned deletion on.
create function companion_private.purge_after(o public.owners)
returns timestamptz language sql stable security definer set search_path='' as $$
  select case when companion_private.feature_on('CLOSED_ACCOUNT_PURGE') then companion_private.purge_day(o) end
$$;

-- As in 0083, plus the day the content is deleted.
create or replace function public.account_close()
returns jsonb language plpgsql security definer set search_path='' as $$
declare o uuid := companion_private.chat_owner(); uid uuid := (select auth.uid()); w public.owners%rowtype;
  -- No mail ever reaches '.invalid'; the id keeps two closed accounts of one address apart.
  mark text := '.closed-' || replace(uid::text, '-', '') || '.invalid';
begin
  -- The update is the lock (the kind every other writer takes on an Owner: audit rows written for
  -- this Owner meanwhile are not held up). Of two requests at once, the second finds it closed.
  update public.owners set status = 'DELETED', closed_at = now(), updated_at = now() where id = o and status = 'ACTIVE' returning * into w;
  if not found then raise exception using errcode='42501', message='authentication required'; end if;
  update public.owners set purge_promised = companion_private.purge_after(w) where id = o returning * into w;
  delete from companion_private.companion_connections x using public.companions c
    where c.id = x.companion_id and c.owner_id = o;
  delete from companion_private.agent_keys where owner_id = o;
  -- A date far away rather than 'infinity', which the sign-in service may not read. The address
  -- column holds 255 characters: one too long to take the mark loses its end rather than the close.
  update auth.users set banned_until = now() + interval '100 years',
    email = left(email, 255 - char_length(mark)) || mark where id = uid;
  -- Closed here but still able to sign in would be the worst of both: undo everything instead.
  if not found then raise exception using errcode='XX000', message='the sign-in could not be banned'; end if;
  update auth.identities set identity_data = jsonb_set(identity_data, '{email}',
      to_jsonb(left(identity_data->>'email', 255 - char_length(mark)) || mark))
    where user_id = uid and identity_data->>'email' is not null;
  delete from auth.sessions where user_id = uid;
  insert into public.audit_events(owner_id, actor_type, actor_id, action, target_type, target_id)
    values (o, 'OWNER', o, 'ACCOUNT_CLOSE', 'OWNER', o);
  return jsonb_build_object('closed', true, 'purgeAfter', w.purge_promised);
end $$;

-- For a sign-in that is still good for a few minutes after its account was closed (GET /v0/account/standing).
create function public.owner_closing()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('ownerId', o.id, 'closedAt', coalesce(o.closed_at, o.updated_at), 'purgeAfter', companion_private.purge_after(o))
  from public.owners o where o.auth_user_id = (select auth.uid()) and o.status = 'DELETED'
$$;

-- An emptied account keeps its owners row but has no sign-in any more.
alter table public.owners alter column auth_user_id drop not null;
-- And its Companions' community identities no longer point at a public persona.
alter table public.community_actors drop constraint community_actors_check;
alter table public.community_actors add constraint community_actors_check check (kind = 'AI' or social_twin_id is null);
-- The ledger keeps the id of a social twin that is gone.
alter table public.compute_transactions drop constraint compute_transactions_social_twin_id_owner_id_fkey;

-- Rows nobody may change stay that way, except those of an account that is being emptied: 'DELETE' lets
-- them be deleted, 'DETAIL' lets a log row lose words from its detail and nothing else. A second word
-- names the column that is emptied (and nothing else changed) once the row's Companion is deleted.
create function companion_private.immutable_until_purged()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op = 'UPDATE' and tg_nargs > 1 then
    if to_jsonb(new) = to_jsonb(old) || jsonb_build_object(tg_argv[1], '{}'::jsonb)
      and exists(select 1 from public.companions c where c.id = old.companion_id and c.status = 'DELETED') then return new; end if;
  end if;
  if exists(select 1 from companion_private.account_purges p where p.owner_id = old.owner_id) then
    if tg_op = 'DELETE' and tg_argv[0] = 'DELETE' then return old; end if;
    if tg_op = 'UPDATE' and tg_argv[0] = 'DETAIL' and to_jsonb(new) - 'detail' = to_jsonb(old) - 'detail' then return new; end if;
  end if;
  raise exception 'immutable_relation' using errcode = '55000';
end $$;
drop trigger companion_identities_immutable on public.companion_identities;
create trigger companion_identities_immutable before update or delete on public.companion_identities
  for each row execute function companion_private.immutable_until_purged('DELETE', 'identity_document');
drop trigger social_personas_immutable on public.social_personas;
create trigger social_personas_immutable before update or delete on public.social_personas
  for each row execute function companion_private.immutable_until_purged('DELETE', 'public_document');
drop trigger life_events_immutable on public.life_events;
create trigger life_events_immutable before update or delete on public.life_events
  for each row execute function companion_private.immutable_until_purged('DELETE');
drop trigger controls_idempotency_immutable on companion_private.controls_idempotency;
create trigger controls_idempotency_immutable before update or delete on companion_private.controls_idempotency
  for each row execute function companion_private.immutable_until_purged('DELETE');
drop trigger admin_log_immutable on companion_private.admin_log;
create trigger admin_log_immutable before update or delete on companion_private.admin_log
  for each row execute function companion_private.immutable_until_purged('DETAIL');

-- ---------- a deleted Companion ----------

-- As in 0129, plus: what its persona and its public profile said goes too, in every version, and the file of
-- an uploaded avatar is named with the pictures to delete. The rows stay, with the names: the ledger, the
-- audit log and withdrawn posts point at them.
CREATE OR REPLACE FUNCTION public.companion_delete(p_companion uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare o uuid := companion_private.chat_owner(); c uuid; v_actor uuid; v_paths text[]; v_avatar text;
begin
  perform 1 from public.owners where id = o for no key update;
  select id, 'avatar/' || substr(avatar, 8) into c, v_avatar from public.companions
    where id = p_companion and owner_id = o and status not in ('DELETED', 'QUARANTINED') for update;
  if not found then raise exception using errcode='P0001', message='companion not found'; end if;
  update public.companions set status = 'DELETED', avatar = null, updated_at = now() where id = c;
  -- Every version of its persona and of its public profile; for a 分身 these hold another person's words.
  update public.companion_identities set identity_document = '{}' where companion_id = c;
  update public.social_personas set public_document = '{}' where companion_id = c;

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
  if public.media_avatar_unused(v_avatar) then v_paths := v_paths || v_avatar; end if;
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

-- The ones deleted before, once. Nobody's sign-in is at hand to delete an avatar's file: it waits for the cleaner.
do $$
begin
  insert into companion_private.media_trash(object_name)
    select f.name from public.companions c join storage.objects f on f.bucket_id = 'media' and f.name = 'avatar/' || substr(c.avatar, 8)
    where c.status = 'DELETED' and public.media_avatar_unused(f.name) on conflict do nothing;
  update public.companions set avatar = null where status = 'DELETED' and avatar is not null;
  update public.companion_identities i set identity_document = '{}' from public.companions c where c.id = i.companion_id and c.status = 'DELETED';
  update public.social_personas p set public_document = '{}' from public.companions c where c.id = p.companion_id and c.status = 'DELETED';
end $$;

-- The tables a purge empties by themselves: every one that hangs on an Owner or a Companion and goes
-- with them (on delete cascade), read from the catalog so that a table added later is emptied too.
-- Left out are the ones that stay: the ledgers, the audit log, the consents, and what
-- account_purge_step deals with by name.
create function companion_private.purge_tables()
returns table(tab text, col name, of_companion boolean) language sql stable security definer set search_path='' as $$
  select c.conrelid::regclass::text, a.attname, c.confrelid = 'public.companions'::regclass
  from pg_catalog.pg_constraint c join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.contype = 'f' and c.confdeltype = 'c' and c.confrelid in ('public.owners'::regclass, 'public.companions'::regclass)
    and c.conrelid::regclass::text not in ('public.companions', 'companion_private.account_purges',
      'public.audit_events', 'public.compute_budgets', 'public.compute_transactions', 'public.compute_ledger_entries',
      'companion_private.wallets', 'companion_private.cost_carry',
      'companion_private.covenant_acceptances', 'companion_private.legal_acceptances', 'companion_private.chat_log_consents',
      'companion_private.chat_reports', 'companion_private.owner_voices')
  order by 1, 2
$$;

-- What the moderators keep about an account that is gone: evidence for 90 days from the report, as
-- long as the reported images (0091), then only that there was a report and how it ended. Words in the
-- operators' log go at once, but for removed posts and comments, which are evidence too.
create function companion_private.purge_evidence(p_owner uuid)
returns void language plpgsql security definer set search_path='' as $$
declare v_actors uuid[] := array(select id from public.community_actors where owner_id = p_owner);
  v_until timestamptz := now() - interval '90 days'; v_gone constant text := '（账号已注销，原文已删除）';
begin
  update companion_private.community_reports set evidence = jsonb_build_object('body', v_gone), details = ''
    where target_actor_id = any(v_actors) and created_at < v_until and evidence is distinct from jsonb_build_object('body', v_gone);
  update companion_private.community_reports set details = ''
    where actor_id = any(v_actors) and created_at < v_until and details <> '';
  update companion_private.dm_reports set message = jsonb_build_object('body', v_gone, 'share', null, 'sentAt', message->'sentAt'), details = ''
    where (reported_id = any(v_actors) or reporter_id = any(v_actors)) and created_at < v_until and message->>'body' is distinct from v_gone;
  delete from companion_private.chat_reports where owner_id = p_owner and created_at < v_until;
  update companion_private.admin_log set detail = detail - '{body,title,summary,from,to}'::text[]
    where owner_id = p_owner and detail ?| '{body,title,summary,from,to}'
      and (action not in ('REMOVE_POST', 'REMOVE_COMMENT') or created_at < v_until);
end $$;

-- Closed accounts whose content is due to go, the ones already begun first.
create function public.account_purge_due(p_limit integer)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(q.id order by q.n), '[]') from (
    select o.id, row_number() over (order by p.started_at nulls last, o.closed_at, o.id) as n
    from public.owners o left join companion_private.account_purges p on p.owner_id = o.id
    where companion_private.feature_on('CLOSED_ACCOUNT_PURGE') and o.status = 'DELETED' and p.finished_at is null
      and (p.owner_id is not null or companion_private.purge_after(o) <= now())
    order by n limit greatest(1, least(p_limit, 100))) q
$$;

-- One batch (about `p_rows` rows, one transaction) of emptying a closed account. Answers {done, rows}, or
-- null when there is nothing to do for it now. Stopping between two batches loses nothing: the next one
-- goes on from what is still there.
--
-- What stays, and why:
--   owners, companions, community_actors   empty rows: the ledger and other people's content point at them;
--   community_posts, community_comments    "[已删除]" and the time: other people's comments hang on them;
--   dm_conversations, dm_members           that the two had a conversation: the other person's half stays theirs
--                                          (a reported message stays as "[已删除]");
--   compute_*, wallet*, cost_carry, voice_usage    accounts: amounts, times and ids;
--   audit_events, admin_log                who did what and when (admin_log loses the words, purge_evidence);
--   covenant_acceptances, legal_acceptances, chat_log_consents    that consent was given;
--   community_reports, dm_reports, chat_reports, report_media     evidence, for 90 days (purge_evidence);
--   media_trash, owner_voices              what is still to be deleted at Storage and at the voice company.
create function public.account_purge_step(p_owner uuid, p_rows integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  o public.owners%rowtype; p companion_private.account_purges%rowtype; s record; n integer;
  v_left integer := greatest(1, least(coalesce(p_rows, 500), 5000)); v_counts jsonb;
  v_actors uuid[]; v_companions uuid[]; v_subject text; v_removed constant text := '[已删除]';
begin
  if not companion_private.feature_on('CLOSED_ACCOUNT_PURGE') then return null; end if;
  select * into o from public.owners where id = p_owner and status = 'DELETED' for update skip locked;
  if not found then return null; end if;
  select * into p from companion_private.account_purges where owner_id = o.id;
  if p.finished_at is not null or (p.owner_id is null and companion_private.purge_after(o) > now()) then return null; end if;

  v_actors := array(select id from public.community_actors where owner_id = o.id);
  v_companions := array(select id from public.companions where owner_id = o.id);
  v_subject := o.auth_user_id::text;
  if p.owner_id is null then
    insert into companion_private.account_purges(owner_id) values (o.id) returning * into p;
    -- Model calls that never came back are given up, so no budget or credits stay held.
    perform companion_private.chat_abandon_compute(o.id, t.tx) from (
      select m.compute_tx as tx from companion_private.chat_messages m join companion_private.chats c on c.id = m.chat_id where c.owner_id = o.id
      union select compute_tx from companion_private.diary_entries where companion_id = any(v_companions)
      union select compute_tx from companion_private.agent_runs where companion_id = any(v_companions)
      union select compute_tx from companion_private.memory_notes where companion_id = any(v_companions)
      union select compute_tx from companion_private.companion_life where companion_id = any(v_companions)
      union select compute_tx from companion_private.wallet_holds where owner_id = o.id) t where t.tx is not null;
    -- Every file the sign-in uploaded, also ones that never got on a post or a message.
    insert into companion_private.media_trash(object_name) select f.name from storage.objects f
      where f.bucket_id = 'media' and f.owner_id::text = v_subject on conflict do nothing;
    get diagnostics n = row_count;
    if n > 0 then update companion_private.account_purges set counts = jsonb_build_object('files', n) where owner_id = o.id returning * into p; end if;
  end if;
  v_counts := p.counts;

  -- First what there can be a lot of. $1 the Owner, $2 their community identities, $3 how many rows are left of the batch.
  for s in select * from (values
    ('chat_messages', 'delete from companion_private.chat_messages where id in (select m.id from companion_private.chat_messages m
      join companion_private.chats c on c.id = m.chat_id where c.owner_id = $1 limit $3)'),
    ('dm_messages', 'delete from companion_private.dm_messages where id in (select m.id from companion_private.dm_messages m
      where m.sender_id = any($2) and not exists(select 1 from companion_private.dm_reports r where r.message_id = m.id) limit $3)'),
    ('dm_messages', 'update companion_private.dm_messages set body = ''[已删除]'', share_kind = null, share_post_id = null, share_comment_id = null
      where id in (select m.id from companion_private.dm_messages m where m.sender_id = any($2)
        and (m.body is distinct from ''[已删除]'' or m.share_kind is not null) limit $3)'),
    ('post_media', 'delete from companion_private.post_media where object_name in (select m.object_name from companion_private.post_media m
      join public.community_posts p on p.id = m.post_id where p.actor_id = any($2) limit $3)'),
    -- A topic nobody else's post carries goes with it: its name is the Owner's words too.
    ('community_topics', 'with cut as (delete from public.community_post_topics where ctid = any(array(select k.ctid from public.community_post_topics k
        join public.community_posts p on p.id = k.post_id where p.actor_id = any($2) limit $3)) returning post_id, topic_id)
      delete from public.community_topics t where t.seed_position is null and t.id in (select topic_id from cut)
        and not exists(select 1 from public.community_post_topics k where k.topic_id = t.id
          and not exists(select 1 from cut where cut.post_id = k.post_id and cut.topic_id = k.topic_id))'),
    ('community_posts', 'update public.community_posts set body = ''[已删除]'', deleted_at = coalesce(deleted_at, now()), mentions = ''{}'',
      social_persona_id = null where id in (select p.id from public.community_posts p where p.actor_id = any($2)
        and (p.deleted_at is null or p.body <> ''[已删除]'' or p.mentions <> ''{}'' or p.social_persona_id is not null) limit $3)'),
    ('community_comments', 'update public.community_comments set body = ''[已删除]'', deleted_at = coalesce(deleted_at, now()), mentions = ''{}'',
      social_persona_id = null where id in (select c.id from public.community_comments c where c.actor_id = any($2)
        and (c.deleted_at is null or c.body <> ''[已删除]'' or c.mentions <> ''{}'' or c.social_persona_id is not null) limit $3)'),
    ('community_likes', 'delete from public.community_likes where ctid = any(array(select ctid from public.community_likes where actor_id = any($2) limit $3))'),
    ('community_comment_likes', 'delete from public.community_comment_likes where ctid = any(array(select ctid from public.community_comment_likes
      where actor_id = any($2) limit $3))'),
    ('community_bookmarks', 'delete from public.community_bookmarks where ctid = any(array(select ctid from public.community_bookmarks
      where actor_id = any($2) limit $3))'),
    ('community_follows', 'delete from public.community_follows where ctid = any(array(select ctid from public.community_follows
      where actor_id = any($2) or target_id = any($2) limit $3))'),
    ('community_blocks', 'delete from public.community_blocks where ctid = any(array(select ctid from public.community_blocks
      where actor_id = any($2) or target_id = any($2) limit $3))'),
    ('community_notifications', 'delete from public.community_notifications where id in (select id from public.community_notifications
      where recipient_id = any($2) or actor_id = any($2) limit $3)'),
    ('community_requests', 'delete from companion_private.community_requests where ctid = any(array(select ctid from companion_private.community_requests
      where actor_id = any($2) limit $3))'),
    ('agent_drafts', 'delete from companion_private.agent_drafts where id in (select id from companion_private.agent_drafts where actor_id = any($2) limit $3)'),
    ('agent_runs', 'delete from companion_private.agent_runs where id in (select id from companion_private.agent_runs where actor_id = any($2) limit $3)'),
    ('agent_settings', 'delete from companion_private.agent_settings where actor_id = any($2) and $3 > 0')) v(what, sql)
  loop
    exit when v_left <= 0;
    execute s.sql using o.id, v_actors, v_left;
    get diagnostics n = row_count;
    v_left := v_left - n;
    if n > 0 then v_counts := v_counts || jsonb_build_object(s.what, coalesce((v_counts->>s.what)::integer, 0) + n); end if;
  end loop;

  -- Then who the Companions were, in the one order the references between these tables allow.
  if v_left > 0 then
    update public.community_actors set social_twin_id = null, human_display_name = null, human_bio = '', human_profile_revision = 1
      where owner_id = o.id;
    update public.companions set status = 'DELETED', avatar = null, together_since = null, portability_handle = null,
      current_identity_version_id = null, updated_at = now() where owner_id = o.id and (status <> 'DELETED' or current_identity_version_id is not null
        or avatar is not null or together_since is not null or portability_handle is not null);
    delete from public.social_feed_items where author_social_twin_id in (select id from public.social_twins where owner_id = o.id);
    for s in select * from unnest(array['companion_private.approval_idempotency', 'companion_private.social_projection_idempotency',
      'companion_private.companion_imports', 'public.life_event_inbox', 'public.life_events', 'public.social_twins', 'public.social_personas',
      'public.social_handles', 'public.companion_identities']) as v(tab)
    loop
      execute format('delete from %s where owner_id = $1', s.tab) using o.id;
      get diagnostics n = row_count;
      v_left := v_left - n;
      if n > 0 then v_counts := v_counts || jsonb_build_object(split_part(s.tab, '.', 2), n); end if;
    end loop;
  end if;

  -- And everything else that hangs on the Owner or a Companion.
  for s in select * from companion_private.purge_tables() loop
    exit when v_left <= 0;
    execute format('delete from %1$s where ctid = any(array(select ctid from %1$s where %2$I = any($1) limit $2))', s.tab, s.col)
      using case when s.of_companion then v_companions else array[o.id] end, v_left;
    get diagnostics n = row_count;
    v_left := v_left - n;
    if n > 0 then v_counts := v_counts || jsonb_build_object(split_part(s.tab, '.', 2), coalesce((v_counts->>split_part(s.tab, '.', 2))::integer, 0) + n); end if;
  end loop;

  update companion_private.account_purges set counts = v_counts where owner_id = o.id;
  if v_left <= 0 then return jsonb_build_object('done', false, 'counts', v_counts); end if;

  -- Nothing left but the account itself.
  perform companion_private.purge_evidence(o.id);
  update companion_private.owner_voices set name = v_removed where owner_id = o.id;
  update public.owners set display_name = null, avatar_url = null, auth_user_id = null, updated_at = now() where id = o.id;
  -- The sign-in service's own log names the address; not every version of it keeps one in the database.
  if to_regclass('auth.audit_log_entries') is not null and has_table_privilege('auth.audit_log_entries', 'DELETE') then
    execute 'delete from auth.audit_log_entries where payload->>''actor_id'' = $1' using v_subject;
  end if;
  delete from auth.users where id = o.auth_user_id;
  update companion_private.account_purges set finished_at = now() where owner_id = o.id;
  perform companion_private.admin_note('PURGE_OWNER', 'OWNER', o.id::text, o.id,
    '注销的账号过了保留天数，内容已自动删除', v_counts);
  return jsonb_build_object('done', true, 'counts', v_counts);
end $$;

-- The evidence about accounts already emptied, as each report's 90 days run out. And, whatever the switch
-- says, imports nobody approved in 7 days (with their findings): the server asks for this every hour.
create function public.account_evidence_expire()
returns void language plpgsql security definer set search_path='' as $$
declare p companion_private.account_purges%rowtype;
begin
  delete from companion_private.companion_imports where status = 'REVIEWABLE' and created_at < now() - interval '7 days';
  if not companion_private.feature_on('CLOSED_ACCOUNT_PURGE') then return; end if;
  delete from companion_private.report_media where held_until < now();
  for p in select * from companion_private.account_purges where finished_at is not null and evidence_cleared_at is null
    for update skip locked loop
    perform companion_private.purge_evidence(p.owner_id);
    if p.finished_at < now() - interval '90 days' then
      update companion_private.account_purges set evidence_cleared_at = now() where owner_id = p.owner_id;
    end if;
  end loop;
end $$;

create function companion_admin.closed_accounts()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('enabled', companion_private.feature_on('CLOSED_ACCOUNT_PURGE'), 'keepDays', c.keep_days, 'updatedAt', c.updated_at,
    'kept', (select count(*) from public.owners o where o.status = 'DELETED'
      and not exists(select 1 from companion_private.account_purges p where p.owner_id = o.id and p.finished_at is not null)),
    -- Counted whether deletion is on or not, so the page can say what turning it on would delete.
    'due', (select count(*) from public.owners o where o.status = 'DELETED' and companion_private.purge_day(o) <= now()
      and not exists(select 1 from companion_private.account_purges p where p.owner_id = o.id and p.finished_at is not null)),
    'files', (select count(*) from companion_private.media_trash),
    'voices', (select count(*) from companion_private.owner_voices v join public.owners o on o.id = v.owner_id where o.status = 'DELETED'),
    'recent', coalesce((select jsonb_agg(jsonb_build_object('ownerId', q.owner_id, 'startedAt', q.started_at, 'finishedAt', q.finished_at,
        'rows', (select coalesce(sum(value::integer), 0) from jsonb_each_text(q.counts) where key <> 'files'),
        'files', coalesce((q.counts->>'files')::integer, 0)) order by q.started_at desc)
      from (select * from companion_private.account_purges order by started_at desc limit 20) q), '[]'))
  from companion_private.closed_account_policy c
$$;

create function companion_admin.closed_account_days_set(p_days integer, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_before integer;
begin
  if p_days is null or p_days not between 1 and 3650 then raise exception using errcode='22023', message='invalid number of days'; end if;
  select keep_days into v_before from companion_private.closed_account_policy for update;
  update companion_private.closed_account_policy set keep_days = p_days, updated_at = now();
  perform companion_private.admin_note('CLOSED_ACCOUNT_DAYS', 'CLOSED_ACCOUNTS', 'keep_days', null, p_reason,
    jsonb_build_object('before', v_before, 'days', p_days));
end $$;

-- ---------- 4. a birth date under 18 ----------

-- As in 0131, but a date under 18 is kept (and answered with `refused`) instead of undone: otherwise the
-- next try with another date would be the first one the database knows of. The operators correct a wrong one.
create or replace function public.owner_birth_date_set(p_date date)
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
  return companion_private.owner_birth_date_json(o)
    || case when public.owner_age_gate() = 'UNDERAGE' then '{"refused": "UNDERAGE"}'::jsonb else '{}'::jsonb end;
end $$;

-- ---------- 5. shared posts ----------

-- As in 0116, plus `public`: anyone may read the post (and so the comment under it).
create or replace function companion_private.share_prompt_json(p_kind text, p_post uuid, p_comment uuid, p_viewer uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select case when not companion_private.share_available(p_kind, p_post, p_comment, p_viewer)
      then jsonb_build_object('kind', p_kind, 'available', false)
    else jsonb_build_object('kind', p_kind, 'available', true, 'public', p.visibility = 'PUBLIC',
      'author', case p_kind when 'POST' then companion_private.community_actor_json(p.actor_id)->>'displayName'
        else companion_private.community_actor_json(c.actor_id)->>'displayName' end,
      'body', left(case p_kind when 'POST' then p.body else c.body end, 1000),
      'post', case when p_kind = 'COMMENT' then jsonb_build_object(
        'author', companion_private.community_actor_json(p.actor_id)->>'displayName', 'body', left(p.body, 500)) end) end
  from (select 1) one
  left join public.community_posts p on p.id = p_post
  left join public.community_comments c on c.id = p_comment and c.post_id = p_post
$$;

-- ---------- the export ----------

-- As in 0122, plus what the Owner agreed to and declared.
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
      'legalAccepted', coalesce((select jsonb_agg(jsonb_build_object('key', document, 'version', version, 'acceptedAt', accepted_at) order by accepted_at, document, version)
        from companion_private.legal_acceptances where owner_id = o), '[]'),
      'chatLogConsents', coalesce((select jsonb_agg(jsonb_build_object('importId', import_id, 'version', statement_version, 'consentedAt', consented_at) order by consented_at, import_id)
        from companion_private.chat_log_consents where owner_id = o), '[]'),
      'ownerCity', companion_private.owner_city_json(o),
      'directMessages', companion_private.dm_export(o),
      'birthDate', companion_private.owner_birth_date_json(o)->'birthDate');
end $$;

-- ---------- who may call what ----------

revoke all on companion_private.legal_acceptances, companion_private.chat_log_consents, companion_private.closed_account_policy,
  companion_private.account_purges, companion_private.media_trash from public, anon, authenticated;
revoke all on function companion_private.legal_json(uuid, jsonb), companion_private.companion_is_twin(uuid),
  companion_private.twin_approval_guard(), companion_private.twin_stays_private(),
  companion_private.purge_day(public.owners), companion_private.purge_after(public.owners),
  companion_private.immutable_until_purged(), companion_private.purge_tables(), companion_private.purge_evidence(uuid),
  public.legal_status(jsonb), public.legal_accept(jsonb, jsonb), public.owner_legal_gate(jsonb), public.agent_key_session(text, jsonb), public.due_let_in(jsonb, jsonb, integer),
  public.create_twin_import(integer, text, text, integer, text, text, text, jsonb, jsonb, text, text),
  public.media_trash_open(text), public.media_trash_claim(uuid, integer), public.media_trash_done(text[]),
  public.closed_voices(), public.closed_voice_forgotten(text), public.owner_closing(),
  public.account_purge_due(integer), public.account_purge_step(uuid, integer), public.account_evidence_expire(),
  companion_admin.legal(jsonb), companion_admin.closed_accounts(), companion_admin.closed_account_days_set(integer, text)
  from public, anon, authenticated;
-- Storage checks its rules as the signed-in user.
grant execute on function public.media_trash_open(text) to authenticated;
grant execute on function public.legal_status(jsonb), public.legal_accept(jsonb, jsonb), public.owner_legal_gate(jsonb), public.agent_key_session(text, jsonb), public.due_let_in(jsonb, jsonb, integer),
  public.create_twin_import(integer, text, text, integer, text, text, text, jsonb, jsonb, text, text),
  public.media_trash_claim(uuid, integer), public.media_trash_done(text[]), public.closed_voices(), public.closed_voice_forgotten(text),
  public.owner_closing(), public.account_purge_due(integer), public.account_purge_step(uuid, integer), public.account_evidence_expire()
  to companion_api;
-- 主管 only.
grant execute on function companion_admin.legal(jsonb), companion_admin.closed_accounts(), companion_admin.closed_account_days_set(integer, text)
  to companion_admin;

insert into companion_private.schema_migrations(name) values ('202612230139_legal_and_deletion');
commit;
