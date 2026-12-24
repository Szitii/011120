#!/usr/bin/env bash
# 在数据库上补执行还没执行过的迁移。
# 用法：ADMIN_DB=<管理员连接串> bash backend/scripts/migrate.sh [--from-zero]
#   --from-zero：数据库是空的（新建的 Supabase 项目），从第一个迁移开始执行。不写它时遇到空库会停下。
#
# - 迁移文件用这个脚本所在仓库里的；线上部署时由 deploy.sh 保证仓库停在 GitHub 的 main 上。
# - 从 202611270069 起，每个迁移执行完把自己的文件名写进 companion_private.schema_migrations，
#   这里只看这张表：新增迁移不用改这个脚本。
# - 每个迁移文件自己是一个事务（begin … commit）：中途出错，这个文件什么都不生效，脚本停下。
# - 不打印连接串，也不把它放进命令的参数里。
set -euo pipefail
. "$(dirname "$0")/ops-lib.sh"
: "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
use_database "$ADMIN_DB"
if ! has_migration_table; then
  if [ "${1:-}" != --from-zero ]; then
    echo "这个数据库没有迁移记录表：它是空库，或者停在 0069 之前。从零搭建加 --from-zero（见 docs/manual/DEPLOY.md 的“从零搭一套”）。" >&2
    exit 1
  fi
  if ! is_empty_database; then
    echo "--from-zero 只用在空库上，而这个库里已经有表。没有执行。" >&2
    exit 1
  fi
fi
apply_migrations
