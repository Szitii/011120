#!/usr/bin/env bash
# 把线上数据库（结构 + 数据）备份成一个文件。deploy.sh 在执行迁移前会调用它；也可以单独运行、定时运行。
# 用法：ADMIN_DB=<管理员连接串> bash backend/scripts/backup.sh <保存到哪个目录> [文件名里的标记]
#
# 备份的是：我们自己的三个 schema（public、companion_private、companion_admin），加上 Supabase 的
# auth（登录账号，恢复后老用户才能用原来的账号登录）和 storage（图片的登记；图片文件本身在 Supabase
# 存储里，不在这个备份里）。
#
# 备份文件里有用户的聊天、记忆和登录账号：目录设成只有自己能读，文件不要上传、不要进仓库。
# 超过 30 天的旧备份在新备份成功后删除（用户删号后，他的数据最多在备份里再留 30 天）。
# 怎么恢复见 docs/manual/DEPLOY.md 的“备份和恢复”。
set -euo pipefail
: "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
DIR="${1:?用法：backup.sh <目录> [标记]}"
LABEL="${2:-manual}"
KEEP_DAYS=30
mkdir -p "$DIR"
chmod 700 "$DIR"
umask 077
file="$DIR/data-$(date -u +%Y%m%dT%H%M%SZ)-$LABEL.dump"
# 先写到临时文件：备份中途失败时不留下一个看起来完整的文件。失败时把临时文件删掉（连不上数据库也会留下一个空的）。
trap 'rm -f "$file.part"' EXIT
pg_dump "$ADMIN_DB" --format=custom --no-owner --no-privileges \
  --schema=public --schema=companion_private --schema=companion_admin --schema=auth --schema=storage \
  --file="$file.part"
# 能读出目录才算数：一个读不回来的备份等于没有。
tables="$(pg_restore --list "$file.part" | grep -c ' TABLE DATA ' || true)"
if [ "$tables" -lt 20 ]; then
  echo "备份里只有 $tables 张表的数据，不对劲，没有保留。" >&2
  exit 1
fi
mv "$file.part" "$file"
echo "备份完成：${file}（$(du -h "$file" | cut -f1 | tr -d ' ')，$tables 张表的数据）"
find "$DIR" -name 'data-*.dump' -type f -mtime +"$KEEP_DAYS" -delete
