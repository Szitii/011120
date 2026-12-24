#!/usr/bin/env bash
# 演练恢复：在本机起一个临时的 PostgreSQL 17，做成新 Supabase 项目的样子，把一个备份恢复进去（restore.sh，
# 和真的恢复是同一个脚本），检查，然后全部删掉。不连线上，不改任何东西。
#
#   bash backend/scripts/restore-drill.sh [备份文件]      不给文件时用 ~/GE/011120-backups 里最新的一个
#
# 临时的库只在一个自己能读的临时目录里，不监听网络端口；脚本结束（或者中途停下）时连目录一起删除。
# 建议每个月做一次，每次改了备份或恢复的脚本也做一次。
set -euo pipefail
. "$(dirname "$0")/ops-lib.sh"
FILE="${1:-}"
if [ -z "$FILE" ]; then FILE="$(ls "$HOME"/GE/011120-backups/data-*.dump "$HOME"/GE/011120-backups/data-*.dump.enc 2>/dev/null | awk -F/ '{print $NF "\t" $0}' | sort | tail -1 | cut -f2- || true)"; fi
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "没有备份文件${FILE:+：$FILE}。" >&2; exit 1; }
use_postgres_17
echo "演练恢复：$FILE"
started=$SECONDS
umask 077
box="$(mktemp -d)"
trap 'pg_ctl -D "$box/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$box"' EXIT
# 超级用户叫 supabase_admin，和 Supabase 上一样；我们拿到的 postgres 不是超级用户。
initdb -D "$box/data" -U supabase_admin --auth=trust -E UTF8 --locale-provider=builtin --locale=C.UTF-8 >/dev/null
printf "listen_addresses=''\nunix_socket_directories='%s'\nfsync=off\nfull_page_writes=off\n" "$box" >> "$box/data/postgresql.conf"
pg_ctl -D "$box/data" -l "$box/log" -w start >/dev/null || { cat "$box/log" >&2; exit 1; }
admin() { PGHOST="$box" PGUSER=supabase_admin PGDATABASE=postgres psql -X -q -v ON_ERROR_STOP=1 "$@"; }

admin <<'SQL'
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role supabase_storage_admin nologin noinherit;
create role postgres login createrole createdb replication bypassrls;
grant anon, authenticated, service_role, supabase_storage_admin to postgres with admin option;
-- Supabase 给 postgres 单独开了这一项：官方的搬家步骤也靠它在灌数据时不触发触发器。
grant set on parameter session_replication_role to postgres;
grant create on database postgres to postgres;
alter schema public owner to postgres;
create schema extensions;
grant usage, create on schema extensions to postgres;
create extension pgcrypto schema extensions;
create extension "uuid-ossp" schema extensions;
SQL
# auth 和 storage 在新项目里是现成的。它们的样子取自备份本身：和线上当时的一样。不要我们加在上面的策略（迁移会建）。
# --no-owner：备份里记着每样东西的主人（pg_dump 的 --no-owner 管不到这种格式），那是 Supabase 自己的角色，这里没有。
from_backup "$FILE" --list > "$box/toc" || { echo "这个备份打不开：钥匙不对，或者文件坏了。" >&2; exit 1; }
awk '!/^;/ && (($4 == "SCHEMA" && ($6 == "auth" || $6 == "storage")) || ($4 != "SCHEMA" && ($5 ~ /^(auth|storage)$/ || $6 ~ /^(auth|storage)$/ || $7 ~ /^(auth|storage)$/)))' "$box/toc" |
  grep -vE ' (TABLE DATA|SEQUENCE SET|POLICY|COMMENT) ' > "$box/list"
from_backup "$FILE" --no-owner --use-list="$box/list" --file=- | admin >/dev/null
admin <<'SQL'
alter schema storage owner to supabase_storage_admin;
alter table storage.objects owner to supabase_storage_admin;
alter table storage.buckets owner to supabase_storage_admin;
grant usage on schema auth, storage to postgres, anon, authenticated, service_role;
grant all on all tables in schema auth, storage to postgres with grant option;
grant all on all sequences in schema auth, storage to postgres;
grant execute on all functions in schema auth, storage to postgres, anon, authenticated, service_role;
SQL

export PATH
TARGET_DB="postgresql://postgres@${box//\//%2F}/postgres" bash "$OPS_DIR/restore.sh" "$FILE"

# 图片放回去以后的那一步：假装图片都已经传回来了（没有主人），再写回主人。
awk '!/^;/ && $4 == "TABLE" && $5 == "DATA" && $6 == "storage" && $7 == "objects"' "$box/toc" > "$box/list"
if [ -s "$box/list" ]; then
  from_backup "$FILE" --data-only --use-list="$box/list" --file=- | admin >/dev/null
  admin -c "update storage.objects set owner_id = null"
  TARGET_DB="postgresql://postgres@${box//\//%2F}/postgres" bash "$OPS_DIR/restore.sh" --media-owners "$FILE"
fi
echo "演练通过，用了 $((SECONDS - started)) 秒。临时的库已经删掉。"
