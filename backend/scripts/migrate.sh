#!/usr/bin/env bash
# 在数据库上补执行还没执行过的迁移。
# 用法：ADMIN_DB=<管理员连接串> bash backend/scripts/migrate.sh
#
# - 迁移文件用这个脚本所在仓库里的；线上部署时由 deploy.sh 保证仓库停在 GitHub 的 main 上。
# - 从 202611270069 起，每个迁移执行完把自己的文件名写进 companion_private.schema_migrations，
#   这里只看这张表：新增迁移不用改这个脚本。
# - 每个迁移文件自己是一个事务（begin … commit）：中途出错，这个文件什么都不生效，脚本停下。
# - 不打印连接串。
set -euo pipefail
: "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
DIR="$(cd "$(dirname "$0")/../supabase/migrations" && pwd)"
FIRST_RECORDED=202611270069
ask() { psql "$ADMIN_DB" -X -At -v ON_ERROR_STOP=1 -c "$1"; }

if [ "$(ask "select to_regclass('companion_private.schema_migrations') is not null")" != "t" ]; then
  echo "这个数据库没有迁移记录表：它是空库，或者停在 0069 之前。从零搭建请按 docs/manual/DEPLOY.md 逐个执行。" >&2
  exit 1
fi
applied="$(ask "select name from companion_private.schema_migrations")"
ran=0
for file in "$DIR"/*.sql; do
  name="$(basename "$file" .sql)"
  # 0069 之前的迁移没有记录，线上都已经执行过。
  [[ "${name%%_*}" < "$FIRST_RECORDED" ]] && continue
  grep -qxF "$name" <<<"$applied" && continue
  if ! grep -qF "values ('$name')" "$file"; then
    echo "迁移 $name 没有把自己写进 schema_migrations（文件末尾要有 insert into companion_private.schema_migrations(name) values ('$name');），没有执行。" >&2
    exit 1
  fi
  echo "执行迁移：$name"
  psql "$ADMIN_DB" -X -q -v ON_ERROR_STOP=1 -f "$file"
  if [ "$(ask "select exists(select 1 from companion_private.schema_migrations where name = '$name')")" != "t" ]; then
    echo "迁移 $name 执行后没有记录，停下检查。" >&2
    exit 1
  fi
  ran=$((ran + 1))
done
if [ "$ran" -eq 0 ]; then echo "没有新的迁移。"; else echo "执行了 $ran 个迁移。"; fi
