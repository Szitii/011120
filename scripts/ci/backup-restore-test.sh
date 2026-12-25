#!/usr/bin/env bash
# Backups and restores, tried from end to end on this computer: a made-up database in a throw-away
# PostgreSQL 17, a made-up home folder, no network. Needs PostgreSQL 17 (initdb) and Node 24.
#
#   bash scripts/ci/backup-restore-test.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
. backend/scripts/ops-lib.sh
use_postgres_17
REPO="$PWD"
box="$(mktemp -d)"
trap 'pg_ctl -D "$box/source" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$box"' EXIT
fail() { echo "FAILED: $1" >&2; exit 1; }
passed() { echo "Backup and restore: $1"; }
# Runs a command that has to fail; its words are kept in $box/said.
refused() { if "$@" > "$box/said" 2>&1; then cat "$box/said" >&2; fail "should have been refused: $*"; fi; }
said() { grep -qF -- "$1" "$box/said" || { cat "$box/said" >&2; fail "did not say: $1"; }; }
count() { find "$1" -maxdepth 1 -name "$2" | wc -l | tr -d ' '; }

# ───── a database with something in it, its auth schema closer to the real one ─────
initdb -D "$box/source" -U postgres --auth=trust -E UTF8 >/dev/null
printf "listen_addresses=''\nunix_socket_directories='%s'\nfsync=off\nfull_page_writes=off\n" "$box" >> "$box/source/postgresql.conf"
pg_ctl -D "$box/source" -l "$box/source.log" -w start >/dev/null || { cat "$box/source.log" >&2; fail "the database does not start"; }
PGHOST="$box" psql -X -q -U postgres -d postgres -c "create database app"
SOURCE="postgresql://postgres:pass%2Fword@${box//\//%2F}/app"
export DATABASE_URL="$SOURCE" COMPANION_SOCIAL_DEV_DATABASE=1
npm run -s dev:mobile:db:init >/dev/null
for suite in community account chat memory app-errors; do node --experimental-strip-types "backend/db-tests/$suite-runtime.ts" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "$suite"; }; done
source_db() { PGHOST="$box" psql -X -q -At -U postgres -d app -v ON_ERROR_STOP=1 "$@"; }
source_db <<'SQL'
create type auth.aal_level as enum ('aal1', 'aal2');
alter table auth.users add column encrypted_password varchar(255), add column phone text unique default null,
  add column confirmed_at timestamptz generated always as (banned_until) stored;
create table auth.schema_migrations (version varchar(255) primary key);
insert into auth.schema_migrations values ('20250101000000');
insert into auth.identities(user_id, identity_data) select id, jsonb_build_object('email', id || '@example.test') from auth.users u
  where not exists(select 1 from auth.identities i where i.user_id = u.id) and id::text not like '%c1';
insert into storage.objects(bucket_id, name, owner_id) select 'media', 'chat/' || gen_random_uuid() || '.jpg', id from auth.users limit 3;
insert into companion_private.app_errors(owner_id, group_hash, fatal, message, platform, occurred_at)
  select id, repeat('a', 64), true, E'a\\.b\n\\.\nCOPY x (y) FROM stdin;\n你好', 'IOS', now() from public.owners limit 1;
-- On Supabase these two schemas belong to roles of its own, and a backup keeps the names of the owners.
create role supabase_auth_admin nologin noinherit;
create role supabase_storage_admin nologin noinherit;
alter schema auth owner to supabase_auth_admin;
alter table auth.users owner to supabase_auth_admin;
alter table auth.identities owner to supabase_auth_admin;
alter table auth.sessions owner to supabase_auth_admin;
alter table auth.audit_log_entries owner to supabase_auth_admin;
alter table auth.schema_migrations owner to supabase_auth_admin;
alter type auth.aal_level owner to supabase_auth_admin;
alter function auth.uid() owner to supabase_auth_admin;
alter schema storage owner to supabase_storage_admin;
alter table storage.buckets owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
SQL

# ───── a maintainer's home: the scripts it installed before backups were encrypted ─────
export HOME="$box/home" NOTICES="$box/notices"
unset BACKUP_KEY_FILE BACKUP_COPY_DIR
BACKUPS="$HOME/GE/011120-backups"
mkdir -p "$HOME/GE" "$box/bin"
ln -s "$REPO" "$HOME/GE/011120-deploy"
printf '%s\n' "$SOURCE" > "$HOME/.011120-password"
# Nothing here may reach the person at this computer, or wait.
printf '#!/bin/sh\necho "$@" >> "$NOTICES"\n' > "$box/bin/osascript"
printf '#!/bin/sh\n' > "$box/bin/sleep"
chmod +x "$box/bin/osascript" "$box/bin/sleep"
export PATH="$box/bin:$PATH"
cat > "$box/old-daily.sh" <<'EOS'
set -uo pipefail
D=~/GE/011120-deploy
DIR=~/GE/011120-backups
export PATH="/Applications/Postgres.app/Contents/Versions/17/bin:$PATH"   # pg_dump
for try in 1 2 3 4 5; do
  ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-password)" bash "$D/backend/scripts/backup.sh" "$DIR" daily && exit 0
  [ "$try" = 5 ] || sleep 60
done
osascript -e 'display notification "failed"' || true
exit 1
EOS
daily() { bash "$REPO/scripts/maintainer/011120-backup.sh"; }
notices() { if [ -f "$NOTICES" ]; then wc -l < "$NOTICES" | tr -d ' '; else echo 0; fi; }

/bin/bash "$box/old-daily.sh" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "the daily job installed before has to go on after the merge"; }
said "没有加密"; said "setup-mac.sh"; said "备份完成"
[ "$(count "$BACKUPS" '*-daily.dump')" = 1 ] && [ "$(count "$BACKUPS" '*.enc')" = 0 ] && [ "$(notices)" = 1 ] || fail "one plain backup and one notice"
plain="$(ls "$BACKUPS"/*-daily.dump)"
passed "before setup-mac.sh has run again, the daily job still backs up, and says loudly that it is not encrypted"

refused env ADMIN_DB="$SOURCE" bash backend/scripts/backup.sh "$BACKUPS" before-0.0.0
said "找不到加密用的钥匙"
refused env ADMIN_DB="$SOURCE" bash backend/scripts/backup.sh "$BACKUPS"
refused daily
said "找不到加密用的钥匙"
[ "$(find "$BACKUPS" -type f | wc -l | tr -d ' ')" = 1 ] && [ "$(notices)" = 2 ] || fail "nothing written without a key, one notice"
passed "everybody else is refused without the key, and nothing is written"

# ───── what setup-mac.sh does: a key, then the new scripts ─────
make_backup_key
# A pg_dump and psql that note how they were called.
for tool in pg_dump psql; do printf '#!/bin/sh\necho "%s $*" >> "%s"\nexec "%s" "$@"\n' "$tool" "$box/called" "$(command -v $tool)" > "$box/bin/$tool"; chmod +x "$box/bin/$tool"; done
ADMIN_DB="$SOURCE" bash backend/scripts/backup.sh "$BACKUPS" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "encrypted backup"; }
grep -q '^pg_dump ' "$box/called" || fail "pg_dump was not seen"
if grep -qE 'pass|postgresql:' "$box/called"; then fail "the connection string is in the arguments"; fi
rm "$box/bin/pg_dump" "$box/bin/psql"
[ "$(source_db -c "select string_agg(label, ' ' order by at) from companion_private.backup_runs")" = "daily manual" ] || fail "every backup is noted in the database"
# Before the migration that makes the table, and with a note that is refused: the backup counts all the same.
source_db -c "alter table companion_private.backup_runs rename to backup_runs_later"
ADMIN_DB="$SOURCE" bash backend/scripts/backup.sh "$box/unnoted" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "a backup without the table"; }
said "备份完成"; if grep -q '⚠️' "$box/said"; then fail "nothing is wrong without the table"; fi
source_db -c "alter table companion_private.backup_runs_later rename to backup_runs; alter table companion_private.backup_runs add constraint refused check (label <> 'it''s')"
ADMIN_DB="$SOURCE" bash backend/scripts/backup.sh "$box/unnoted" "it's" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "a backup whose note is refused"; }
said "备份完成"; said "没能在数据库里记一笔"
source_db -c "alter table companion_private.backup_runs drop constraint refused"
passed "a backup is noted in the database for the console, and one that cannot be is a backup all the same"
daily > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "the new daily job"; }
/bin/bash "$box/old-daily.sh" > "$box/said" 2>&1 || fail "the old daily job with a key"
sealed="$(ls "$BACKUPS"/*-manual.dump.enc)"
[ "$(count "$BACKUPS" '*-daily.dump.enc')" -ge 1 ] && [ "$(count "$BACKUPS" '*.dump')" = 1 ] && [ "$(count "$BACKUPS" '*.part')" = 0 ] || fail "encrypted from now on"
[ "$(head -c 5 "$plain")" = PGDMP ] && [ "$(head -c 6 "$sealed")" = Salted ] || fail "the file is not encrypted"
[ -z "$(find "$BACKUPS" -type f -perm +077 2>/dev/null || find "$BACKUPS" -type f -perm /077)" ] || fail "others can read a backup"
passed "with the key every backup is encrypted, and no command shows the connection string"

# ───── a second place, and the clean-up ─────
second="$box/second disk"
printf '%s\n' "$second" > "$HOME/.011120-backup-copy-dir"
: > "$NOTICES"
daily > "$box/said" 2>&1 || fail "a missing disk is not a failed backup"
said "第二份没有放成"
[ "$(notices)" = 1 ] || fail "never copied: say so"
mkdir -p "$second/keep"
old="data-20200101T000000Z-daily"
for dir in "$BACKUPS" "$second"; do touch -t 202001010000 "$dir/$old.dump" "$dir/$old.dump.enc" "$dir/other.txt"; done
daily > "$box/said" 2>&1 || fail "second copy"
said "第二份：$second"
[ "$(count "$second" 'data-*')" = 1 ] && cmp -s "$second"/data-* "$BACKUPS/$(basename "$second"/data-*)" || fail "the copy differs"
[ "$(count "$BACKUPS" "$old*")" = 0 ] && [ -f "$second/other.txt" ] && [ -f "$plain" ] || fail "clean-up by age"
mv "$second" "$box/unplugged"
daily > /dev/null 2>&1 && [ "$(notices)" = 1 ] || fail "a disk that is away for a day is no news"
touch -t 202001010000 "$BACKUPS/.second-copy"
daily > /dev/null 2>&1 && [ "$(notices)" = 2 ] || fail "a week without a second copy is"
rm "$HOME/.011120-backup-copy-dir"
passed "an encrypted copy goes to the second place, both are cleaned up by age, and a missing disk stops nothing"

# ───── the pictures' part of the daily job stands on its own ─────
printf 'ENDPOINT=http://127.0.0.1:9/storage/v1/s3\nREGION=x\nACCESS_KEY_ID=x\nSECRET_ACCESS_KEY=x\n' > "$HOME/.011120-media-key"
chmod 600 "$HOME/.011120-media-key"
before="$(count "$BACKUPS" '*.enc')"
refused daily
said "备份完成"; said "连不上存储"
[ "$(count "$BACKUPS" '*.enc')" -ge "$before" ] || fail "the database backup is kept"
rm "$HOME/.011120-media-key"
passed "a Storage that does not answer does not cost the database backup"

# ───── restores ─────
for file in "$plain" "$sealed"; do
  bash backend/scripts/restore-drill.sh "$file" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "restore of $file"; }
  said "行数都和备份一致"; said "一个不差"; said "外键都对得上"; said "都有登录账号"; said "能替用户读到会话列表"; said "写回了 3 张图片的主人"; said "演练通过"
done
passed "a backup, encrypted or from before, comes back whole into a database shaped like a new Supabase project"

# A repository that has gone on since the backup was made.
mkdir -p "$box/newer/backend"
cp -R backend/scripts backend/supabase "$box/newer/backend/"
printf "begin;\nupdate public.owners set display_name = 'migrated';\ninsert into companion_private.schema_migrations(name) values ('299901010001_later');\ncommit;\n" > "$box/newer/backend/supabase/migrations/299901010001_later.sql"
bash "$box/newer/backend/scripts/restore-drill.sh" > "$box/said" 2>&1 || { cat "$box/said" >&2; fail "restore with a newer repository"; }
said "执行迁移：299901010001_later"; said "演练恢复：$BACKUPS/"
# The same migration with a reader (a backup) on the table it changes: it gives up soon, leaves nothing, and goes through later.
sed -i.bak "s/^begin;/begin; alter table public.owners add column later int;/" "$box/newer/backend/supabase/migrations/299901010001_later.sql"
migrate() { env ADMIN_DB="$SOURCE" bash "$box/newer/backend/scripts/migrate.sh"; }
later() { source_db -c "select count(*) from information_schema.columns where table_name = 'owners' and column_name = 'later'"; }
PGHOST="$box" PGAPPNAME=reader psql -X -q -U postgres -d app -c "begin; lock table public.owners in access share mode; select pg_sleep(60)" > /dev/null 2>&1 &
until [ "$(source_db -c "select count(*) from pg_stat_activity where application_name = 'reader' and wait_event = 'PgSleep'")" = 1 ]; do /bin/sleep 0.1; done
started=$SECONDS
refused migrate
said "lock timeout"; said "整个没有生效"
[ $((SECONDS - started)) -lt 20 ] && [ "$(later)" = 0 ] || fail "it waits for the reader, or leaves half of itself"
source_db -c "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'reader'" > /dev/null
migrate > "$box/said" 2>&1 && [ "$(later)" = 1 ] || { cat "$box/said" >&2; fail "the same command a second time"; }
passed "a migration that finds a table in use gives up after a few seconds, and the same command does it later"
last="$(ls "$box/newer/backend/supabase/migrations" | grep -v 2999 | tail -1)"
rm "$box/newer/backend/supabase/migrations/$last"
refused bash "$box/newer/backend/scripts/restore-drill.sh"
said "先把仓库更新到最新的 main"
passed "migrations newer than the backup run after its data, and a repository older than the backup is refused"

refused env TARGET_DB="$SOURCE" bash backend/scripts/restore.sh "$sealed"
said "目标库不是空的"
head -c 100000 "$sealed" > "$box/cut.dump.enc"
refused bash backend/scripts/restore-drill.sh "$box/cut.dump.enc"
mv "$HOME/.011120-backup-key" "$box/key"
refused bash backend/scripts/restore-drill.sh "$sealed"
said "没有钥匙"
make_backup_key
refused bash backend/scripts/restore-drill.sh "$sealed"
said "钥匙不对"
passed "a database in use, a damaged file and a wrong key are refused"
