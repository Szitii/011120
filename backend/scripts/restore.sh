#!/usr/bin/env bash
# 把一个备份恢复到一个【新的、空的】Supabase 项目。平时演练用 restore-drill.sh，它在本机起一个临时的库，再调用这个脚本。
#
#   TARGET_DB=<新项目的管理员连接串> bash backend/scripts/restore.sh <备份文件>
#   TARGET_DB=… bash backend/scripts/restore.sh --media-owners <备份文件>   图片放回去以后，再写回每张图是谁传的
#
# 只往空库里恢复：目标库里已经有表，或者已经有登录账号，就什么都不做。所以指错了库也不会盖掉线上数据。
#
# 顺序，任何一步出错就停下：
#   1. 读出备份里执行过哪些迁移，在新库上从零执行到同一个位置：结构、函数、权限都由迁移建，不用备份里的
#      （备份不带权限；而且往比它新的结构里灌数据，会漏掉那些迁移对数据做的事）。
#   2. 在一个事务里：清空迁移自己放进去的初始数据，灌进备份里的数据。这期间不触发外键和触发器：有两张表
#      互相引用，按什么顺序灌都会被外键拦下；账本和日志的触发器也不该再跑一遍。
#   3. 检查：每张表的行数和备份一致，外键没有落空的，函数一个不少，账号登录得上，API 用的角色能读到数据。
#   4. 补执行比备份新的迁移。
# 登录只恢复 auth.users 和 auth.identities：邮箱和密码照旧，所有人要重新登录一次。图片见 --media-owners。
set -euo pipefail
. "$(dirname "$0")/ops-lib.sh"
OWNERS_ONLY=0
if [ "${1:-}" = --media-owners ]; then OWNERS_ONLY=1; shift; fi
: "${TARGET_DB:?先设置 TARGET_DB（新项目的管理员连接串）}"
FILE="${1:?用法：TARGET_DB=… restore.sh [--media-owners] <备份文件>}"
[ -f "$FILE" ] || { echo "没有这个文件：$FILE" >&2; exit 1; }
use_database "$TARGET_DB"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

from_backup "$FILE" --list > "$work/toc" || { echo "这个备份打不开：钥匙不对，或者文件坏了。" >&2; exit 1; }
# 备份里的一部分数据，写成 SQL。$1 = 挑哪些条目（awk 的条件：$4 $5 是种类，$6 是 schema，$7 是名字）
data_of() {
  awk "!/^;/ && ($1)" "$work/toc" > "$work/list"
  from_backup "$FILE" --data-only --use-list="$work/list" --file=-
}

if [ "$OWNERS_ONLY" = 1 ]; then
  # 图片是用存储的钥匙放回去的，放回去以后没有主人；头像和聊天图片要知道是谁传的，本人才看得到。
  {
    echo 'begin; create temp table old_objects (like storage.objects);'
    data_of '$4 == "TABLE" && $5 == "DATA" && $6 == "storage" && $7 == "objects"' | sed 's/^COPY storage\.objects /COPY pg_temp.old_objects /' &&
    cat <<'SQL'
with fixed as (update storage.objects f set owner_id = o.owner_id from pg_temp.old_objects o
  where f.bucket_id = 'media' and o.bucket_id = 'media' and f.name = o.name and o.owner_id is not null and f.owner_id is null returning 1)
select '写回了 ' || count(*) || ' 张图片的主人。' from fixed;
commit;
SQL
  } | psql -X -q -At -v ON_ERROR_STOP=1 | grep '主人'
  exit 0
fi

# ───── 目标是不是空的 ─────
if [ "$(ask "select to_regclass('auth.users') is not null and to_regclass('storage.objects') is not null")" != t ]; then
  echo "目标库里没有 auth 和 storage：它不是一个 Supabase 项目。" >&2; exit 1
fi
if ! is_empty_database || [ "$(ask "select count(*) from auth.users")" != 0 ]; then
  echo "目标库不是空的（已经有表，或者已经有登录账号）。只往新建的空项目里恢复，什么都没有动。" >&2; exit 1
fi

# ───── 1. 结构 ─────
data_of '$4 == "TABLE" && $5 == "DATA" && $6 == "companion_private" && $7 == "schema_migrations"' |
  sed -n '/^COPY /,/^\\\.$/p' | grep -oE '[0-9]{12}_[a-z0-9_]+' | sort > "$work/migrations" || true
[ -s "$work/migrations" ] || { echo "备份里没有迁移记录，不知道它是哪天的结构。" >&2; exit 1; }
while read -r name; do
  [ -f "$MIGRATIONS/$name.sql" ] || { echo "备份里执行过迁移 $name，而这份仓库里没有它：先把仓库更新到最新的 main。" >&2; exit 1; }
done < "$work/migrations"
echo "备份时执行到迁移：$(tail -1 "$work/migrations")。在新库上从零执行到这里。"
# 从零执行时有几百条无害的 WARNING（扩展自带的函数改不了权限）：只在出错时显示别的内容。
apply_migrations "$work/migrations" > "$work/log" 2>&1 || { grep -vE '(WARNING|NOTICE):' "$work/log" >&2; exit 1; }
tail -1 "$work/log"

# ───── 2. 数据 ─────
ours='($6 == "public" || $6 == "companion_private" || $6 == "companion_admin")'
tables="$ours && \$4 == \"TABLE\" && \$5 == \"DATA\""
awk "!/^;/ && $tables {print \$6 \".\" \$7}" "$work/toc" | sort > "$work/tables-backup"
ask "select n.nspname || '.' || c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ($OUR_SCHEMAS) and c.relkind = 'r'" | sort > "$work/tables-here"
if ! diff "$work/tables-backup" "$work/tables-here" > "$work/diff"; then
  echo "迁移建出来的表和备份里的对不上（< 只在备份里，> 只在新库里）：" >&2; cat "$work/diff" >&2; exit 1
fi
echo "灌数据：$(wc -l < "$work/tables-backup" | tr -d ' ') 张表，加上登录账号。"
{
  # 只有前面全部读完才写 commit：文件中途坏了，这个事务就不提交。
  cat <<SQL
begin;
set local session_replication_role = replica;
do \$\$ begin
  execute (select 'truncate ' || string_agg(format('%I.%I', n.nspname, c.relname), ', ')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ($OUR_SCHEMAS) and c.relkind = 'r');
end \$\$;
SQL
  data_of "($tables) || ($ours && \$4 == \"SEQUENCE\" && \$5 == \"SET\") || (\$4 == \"TABLE\" && \$5 == \"DATA\" && \$6 == \"auth\" && (\$7 == \"users\" || \$7 == \"identities\"))" &&
    echo 'commit;'
} | psql -X -q -v ON_ERROR_STOP=1 > /dev/null

# ───── 3. 检查 ─────
bad=0
wrong() { echo "  ✗ $1" >&2; bad=1; }
data_of "($tables) || (\$4 == \"TABLE\" && \$5 == \"DATA\" && \$6 == \"auth\" && (\$7 == \"users\" || \$7 == \"identities\"))" | count_rows | sort > "$work/rows-backup"
while IFS=$'\t' read -r table rows; do echo "select '$table' || E'\\t' || count(*) from $table;"; done < "$work/rows-backup" | psql -X -At -v ON_ERROR_STOP=1 | sort > "$work/rows-here"
if diff "$work/rows-backup" "$work/rows-here" > "$work/diff"; then
  echo "  ✓ $(wc -l < "$work/rows-here" | tr -d ' ') 张表，行数都和备份一致（一共 $(awk -F'\t' '{n += $2} END {print n + 0}' "$work/rows-here") 行）"
else
  wrong "有表的行数和备份不一致（< 备份，> 新库）：$(cat "$work/diff")"
fi

awk '!/^;/ && $4 == "FUNCTION" && ($5 == "public" || $5 == "companion_private" || $5 == "companion_admin") {print $5 "." $6}' "$work/toc" | sed 's/(.*//' | sort > "$work/functions-backup"
ask "select n.nspname || '.' || p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ($OUR_SCHEMAS)
  and not exists(select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')" | sort > "$work/functions-here"
if diff "$work/functions-backup" "$work/functions-here" > "$work/diff"; then
  echo "  ✓ $(wc -l < "$work/functions-here" | tr -d ' ') 个函数，和备份里的一个不差"
else
  wrong "函数和备份里的对不上（< 只在备份里，> 只在新库里）：$(cat "$work/diff")"
fi

# 灌数据时没有检查外键，这里逐个补查。
if orphans="$(psql -X -q -v ON_ERROR_STOP=1 2>&1 <<SQL
do \$\$
declare k record; n bigint; bad text := '';
begin
  for k in select c.conname, c.conrelid::regclass as child, c.confrelid::regclass as parent,
      (select string_agg(format('c.%I = p.%I', a.attname, b.attname), ' and ' order by x.i) from unnest(c.conkey, c.confkey) with ordinality x(a, b, i)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = x.a join pg_attribute b on b.attrelid = c.confrelid and b.attnum = x.b) as pairs,
      (select string_agg(format('c.%I is not null', a.attname), ' and ') from unnest(c.conkey) x(a)
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = x.a) as filled
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace where c.contype = 'f' and n.nspname in ($OUR_SCHEMAS)
  loop
    execute format('select count(*) from %s c where %s and not exists(select 1 from %s p where %s)', k.child, k.filled, k.parent, k.pairs) into n;
    if n > 0 then bad := bad || format(' %s(%s 行)', k.conname, n); end if;
  end loop;
  if bad <> '' then raise exception '有外键落空:%', bad; end if;
end \$\$;
SQL
)"; then echo "  ✓ 外键都对得上"; else wrong "$orphans"; fi

active="from public.owners o where o.status = 'ACTIVE'"
owners="$(ask "select count(*) $active")"
gone="$(ask "select count(*) $active and not exists(select 1 from auth.users u where u.id = o.auth_user_id)")"
signless="$(ask "select count(*) $active and not exists(select 1 from auth.identities i where i.user_id = o.auth_user_id)")"
if [ "$owners" -eq 0 ] || [ "$gone" -gt 0 ] || [ "$signless" -eq "$owners" ]; then
  wrong "在用的账号 $owners 个，其中 $gone 个没有登录账号，$signless 个没有登录方式"
else
  echo "  ✓ $owners 个在用的账号，都有登录账号$([ "$signless" = 0 ] || echo "（$signless 个在备份那天就没有登录方式）")"
fi

# 像 API 服务器那样：用它的角色，替一个用户调用函数。只看有没有回答，不显示内容。
subject="$(ask "select auth_user_id from public.owners where status = 'ACTIVE' order by created_at limit 1")"
answer="$(ask "begin; set local role companion_api; select set_config('request.jwt.claim.sub', '$subject', true);
  select 'features ' || jsonb_typeof(public.platform_features()); select 'chats ' || jsonb_typeof(public.chat_list()->'items'); rollback" 2>"$work/error" || true)"
if [[ "$answer" == *"features object"*"chats array"* ]]; then echo "  ✓ API 的角色能替用户读到会话列表"
else wrong "API 的角色调用函数失败：$(cat "$work/error")"; fi
[ "$bad" = 0 ] || { echo "检查没有通过。" >&2; exit 1; }

# ───── 4. 比备份新的迁移 ─────
apply_migrations
echo "数据恢复好了。"
