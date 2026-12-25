#!/usr/bin/env bash
# 把线上数据库（结构 + 数据）备份成一个加密的文件。deploy.sh 在执行迁移前会调用它；也可以单独运行、定时运行。
# 用法：ADMIN_DB=<管理员连接串> bash backend/scripts/backup.sh <保存到哪个目录> [文件名里的标记]
#
# 备份的是：我们自己的三个 schema（public、companion_private、companion_admin），加上 Supabase 的
# auth（登录账号，恢复后老用户才能用原来的账号登录）和 storage（图片的登记；图片文件本身由
# backup-media.ts 备份）。
#
# 备份里有用户的聊天、记忆和登录账号，所以边导出边加密，明文不落盘。钥匙在 ~/.011120-backup-key
# （setup-mac.sh 生成；BACKUP_KEY_FILE 可以指到别处）。没有钥匙就不备份，只有一个例外，见下面。
# 超过 30 天的旧备份在新备份成功后删除（用户删号后，他的数据最多在备份里再留 30 天）。
#
# 第二份：~/.011120-backup-copy-dir 里写一个文件夹的路径（一行；或者用 BACKUP_COPY_DIR），每次把加密的
# 文件再放一份进去，那里也只留 30 天。文件夹不在（硬盘没插）时只提醒，不算备份失败。
#
# 怎么恢复见 docs/manual/DEPLOY.md 的“备份和恢复”。退出码：0 成功，2 没有钥匙，其他是出错。
set -euo pipefail
. "$(dirname "$0")/ops-lib.sh"
: "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
DIR="${1:?用法：backup.sh <目录> [标记]}"
LABEL="${2:-manual}"
KEEP_DAYS=30

ENDING=dump.enc
if ! has_backup_key; then
  # 2026-12 之前装在 ~/GE 的每天备份不知道有钥匙这回事（它不设 BACKUP_KEY_FILE）。在 setup-mac.sh
  # 重新运行之前，它要是在这里停下，就一份备份都没有了：没有备份比没加密更糟。所以照旧备份，并且每次都提醒。
  if [ "$LABEL" = daily ] && [ -z "${BACKUP_KEY_FILE:-}" ]; then
    ENDING=dump
    echo "⚠️⚠️ 这一份备份【没有加密】：还没有钥匙 $(backup_key_file)。把 ~/GE/011120 更新到最新的 main，运行一次 bash ~/GE/011120/scripts/maintainer/setup-mac.sh，它会生成钥匙，以后的备份都加密。" >&2
    notify "011120 的备份还没有加密" "运行一次 bash ~/GE/011120/scripts/maintainer/setup-mac.sh"
  else
    echo "没有备份：找不到加密用的钥匙 $(backup_key_file)（或者它是空的）。" >&2
    echo "  从来没有过钥匙：把 ~/GE/011120 更新到最新的 main，运行 bash ~/GE/011120/scripts/maintainer/setup-mac.sh，它会生成一把。" >&2
    echo "  以前有过：把另存的那一份放回这个位置，不要新建，否则以前的备份打不开。" >&2
    exit 2
  fi
fi

delete_old() { find "$1" -maxdepth 1 \( -name 'data-*.dump' -o -name 'data-*.dump.enc' \) -type f -mtime +"$KEEP_DAYS" -delete; }

use_database "$ADMIN_DB"
mkdir -p "$DIR"
chmod 700 "$DIR"
umask 077
file="$DIR/data-$(date -u +%Y%m%dT%H%M%SZ)-$LABEL.$ENDING"
# 先写到临时文件：备份中途失败时不留下一个看起来完整的文件。失败时把临时文件删掉（连不上数据库也会留下一个空的）。
trap 'rm -f "$file.part"' EXIT
dump() {
  pg_dump --format=custom --no-owner --no-privileges \
    --schema=public --schema=companion_private --schema=companion_admin --schema=auth --schema=storage
}
if [ "$ENDING" = dump ]; then dump > "$file.part"; else dump | backup_crypt -salt -out "$file.part"; fi
# 从头到尾读得回来才算数：一个读不回来的备份等于没有。
tables="$(from_backup "$file.part" --file=- | count_rows | wc -l | tr -d ' ')" ||
  { echo "备份读不回来，没有保留。" >&2; exit 1; }
if [ "$tables" -lt 20 ]; then
  echo "备份里只有 $tables 张表的数据，不对劲，没有保留。" >&2
  exit 1
fi
mv "$file.part" "$file"
echo "备份完成：${file}（$(du -h "$file" | cut -f1 | tr -d ' ')，$tables 张表的数据）"
# 在数据库里记一笔：管理后台靠它发现备份停了。表还没建就不记；没记成也不算备份失败。
if [ "$(ask "select to_regclass('companion_private.backup_runs') is not null" || true)" = t ]; then
  psql -X -q -v ON_ERROR_STOP=1 -v label="$LABEL" <<<"insert into companion_private.backup_runs(label) values (:'label');" ||
    echo "⚠️ 备份是好的，但没能在数据库里记一笔，管理后台过两天会说没有备份。" >&2
fi
delete_old "$DIR"

copy_dir="${BACKUP_COPY_DIR:-$(head -1 "$HOME/.011120-backup-copy-dir" 2>/dev/null || true)}"
[ -n "$copy_dir" ] || exit 0
copy_dir="${copy_dir/#\~\//$HOME/}"
copy="$copy_dir/$(basename "$file")"
if [ "$ENDING" = dump ]; then
  echo "第二份没有放：没加密的备份不往别处放。" >&2
elif [ -d "$copy_dir" ] && cp -p "$file" "$copy.part" && cmp -s "$file" "$copy.part" && mv "$copy.part" "$copy"; then
  touch "$DIR/.second-copy"
  echo "第二份：$copy"
  delete_old "$copy_dir" || echo "⚠️ 第二份已经放好，但那里超过 $KEEP_DAYS 天的旧备份没有删成，手动删一下：$copy_dir" >&2
else
  rm -f "$copy.part" 2>/dev/null || true
  echo "⚠️ 第二份没有放成：$copy_dir 不在，或者写不进去。这台电脑上的那一份是好的。" >&2
  # 硬盘偶尔没插是平常事；连着 7 天一份都没放成才弹通知。
  if [ -z "$(find "$DIR/.second-copy" -mtime -7 2>/dev/null)" ]; then
    notify "011120 的第二份备份没有放成" "已经 7 天以上没有放进 $copy_dir"
  fi
fi
