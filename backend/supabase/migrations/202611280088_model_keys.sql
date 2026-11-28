begin;

-- Model keys from the admin console (模型 Key).
--
-- Until now a platform model key lived only in the API server's environment: to add or replace one
-- somebody ran a script on a laptop and the server restarted. Now an operator can type a key into
-- the console, for a provider's first key and for its backup key alike.
--
-- The console seals the key for the API server before it reaches the database (X25519 + AES-GCM,
-- backend/src/chat/key-box.ts). Only the API server can open it: its half is made from
-- CONNECTION_SECRET_KEY, and it writes the public half here (model_key_box) for the console to seal
-- with. So the console can put a key in, and neither it, an operator's database login nor a backup
-- of this database can take one out. What is kept in the clear is the last 4 characters, to tell
-- keys apart, and who set it when.
--
-- The API server reads the sealed keys every half minute. A key set here goes before the
-- environment variable of the same name; clearing it brings the variable back. Since the console
-- cannot open a key, the API server tells it what to show (model_key_report): for each key name
-- where the key in use is from, whether a sealed one could not be opened (the server key was
-- changed since), and what the company says is left on it.
--
-- Whoever can act as the API server's database login could swap the public half and so read the
-- NEXT key an operator types. That login is already the one the server answers every request with.
-- It cannot be done quietly: every change of the public half is written to the operators' log
-- (MODEL_KEY_BOX, with the half before and after), and the real server writes its own back within
-- half a minute, which is logged too.

create table companion_private.model_keys (
  -- The provider's name for the key in the model catalog, e.g. DEEPSEEK_API_KEY.
  name text primary key check (name ~ '^[A-Z][A-Z0-9_]{0,99}$'),
  -- Set by an operator.
  sealed text check (char_length(sealed) between 20 and 2000),
  tail text check (char_length(tail) between 1 and 4),
  set_at timestamptz,
  set_by text,
  -- Said by the API server.
  used text check (used in ('STORED', 'ENV', 'NONE')),
  unreadable boolean not null default false,
  balance jsonb,
  reported_at timestamptz,
  check ((sealed is null) = (tail is null))
);
create table companion_private.model_key_box (
  one boolean primary key default true check (one),
  -- 32 bytes, base64url.
  public_key text not null check (public_key ~ '^[A-Za-z0-9_-]{43}$'),
  updated_at timestamptz not null default now()
);
alter table companion_private.model_keys enable row level security;
alter table companion_private.model_keys force row level security;
alter table companion_private.model_key_box enable row level security;
alter table companion_private.model_key_box force row level security;
revoke all on companion_private.model_keys, companion_private.model_key_box from public, anon, authenticated;

-- API server: makes its public half known, and reads the sealed keys as [{name, sealed}].
-- A public half that is new or not the one kept is logged, so nobody replaces it unseen.
create function public.model_keys(p_box text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_before text;
begin
  select b.public_key into v_before from companion_private.model_key_box b for update;
  if v_before is distinct from p_box then
    insert into companion_private.model_key_box as b (public_key) values (p_box)
      on conflict (one) do update set public_key = excluded.public_key, updated_at = now();
    insert into companion_private.admin_log(action, target_type, target_id, reason, detail)
      values ('MODEL_KEY_BOX', 'MODEL_KEY', 'box', 'API 服务器登记了它的加密公钥', jsonb_build_object('before', v_before, 'now', p_box));
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'sealed', k.sealed) order by k.name)
    from companion_private.model_keys k where k.sealed is not null), '[]');
end $$;

-- API server: what it says of each key name, as {"NAME": {"used", "unreadable", "balance"}}.
create function public.model_key_report(p_report jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
  if jsonb_typeof(p_report) is distinct from 'object' then raise exception using errcode='22023', message='invalid report'; end if;
  insert into companion_private.model_keys as k (name, used, unreadable, balance, reported_at)
    select r.key, r.value->>'used', coalesce((r.value->>'unreadable')::boolean, false), nullif(r.value->'balance', 'null'::jsonb), now()
      from jsonb_each(p_report) r
    on conflict (name) do update set used = excluded.used, unreadable = excluded.unreadable, balance = excluded.balance,
      reported_at = excluded.reported_at;
end $$;

-- Operators: the server's public half (null until the API server has run once since this
-- migration), and every key name with what was set here and what the server said.
create function companion_admin.model_keys()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'box', (select b.public_key from companion_private.model_key_box b),
    'keys', coalesce((select jsonb_agg(jsonb_build_object('name', k.name, 'tail', k.tail, 'setAt', k.set_at, 'setBy', k.set_by,
        'used', k.used, 'unreadable', k.unreadable, 'balance', k.balance, 'reportedAt', k.reported_at) order by k.name)
      from companion_private.model_keys k), '[]'))
$$;

-- Operators: sets or replaces a key. p_sealed is the console's sealed text; the log keeps the
-- last 4 characters of the new key and of the one it replaced, never a key.
create function companion_admin.model_key_set(p_name text, p_sealed text, p_tail text, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_before text;
begin
  if p_name is null or p_name !~ '^[A-Z][A-Z0-9_]{0,99}$' or p_sealed is null or p_tail is null then
    raise exception using errcode='22023', message='invalid model key';
  end if;
  select k.tail into v_before from companion_private.model_keys k where k.name = p_name for update;
  insert into companion_private.model_keys as k (name, sealed, tail, set_at, set_by) values (p_name, p_sealed, p_tail, now(), session_user)
    on conflict (name) do update set sealed = excluded.sealed, tail = excluded.tail, set_at = excluded.set_at, set_by = excluded.set_by;
  perform companion_private.admin_note('MODEL_KEY_SET', 'MODEL_KEY', p_name, null, p_reason, jsonb_build_object('tail', p_tail, 'before', v_before));
end $$;

-- Operators: takes away the key set here; the API server goes back to its environment variable of that name, if it has one.
create function companion_admin.model_key_clear(p_name text, p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare v_before text;
begin
  select k.tail into v_before from companion_private.model_keys k where k.name = p_name and k.sealed is not null for update;
  if v_before is null then raise exception using errcode='P0001', message='model key not set'; end if;
  update companion_private.model_keys k set sealed = null, tail = null, set_at = null, set_by = null where k.name = p_name;
  perform companion_private.admin_note('MODEL_KEY_CLEAR', 'MODEL_KEY', p_name, null, p_reason, jsonb_build_object('before', v_before));
end $$;

revoke all on function public.model_keys(text), public.model_key_report(jsonb), companion_admin.model_keys(),
  companion_admin.model_key_set(text, text, text, text), companion_admin.model_key_clear(text, text) from public, anon, authenticated;
grant execute on function public.model_keys(text), public.model_key_report(jsonb) to companion_api;
grant execute on function companion_admin.model_keys(), companion_admin.model_key_set(text, text, text, text),
  companion_admin.model_key_clear(text, text) to companion_admin;

insert into companion_private.schema_migrations(name) values ('202611280088_model_keys');

commit;
