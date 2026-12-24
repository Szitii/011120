#!/usr/bin/env bash
# 每天的线上备份，由定时任务 local.011120.backup 运行。说明见 docs/manual/DEPLOY.md 的“备份和恢复”。
# 这个文件由 scripts/maintainer/setup-mac.sh 装到 ~/GE/011120-backup.sh，要改请改仓库里的这一份再重新运行它。
set -uo pipefail
D=~/GE/011120-deploy
DIR=~/GE/011120-backups
export PATH="/Applications/Postgres.app/Contents/Versions/17/bin:$PATH"   # pg_dump
export BACKUP_KEY_FILE=~/.011120-backup-key
echo "== $(date '+%Y-%m-%d %H:%M:%S')"
notify() { osascript -e "display notification \"$1，原因见 ~/GE/011120-backups/daily.log\" with title \"011120 备份失败\"" || true; }

# 数据库。连不上时每分钟再试一次；没有钥匙（退出码 2）再试也没用。
status=1
for try in 1 2 3 4 5; do
  ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-password)" bash "$D/backend/scripts/backup.sh" "$DIR" daily
  status=$?
  if [ "$status" = 0 ] || [ "$status" = 2 ] || [ "$try" = 5 ]; then break; fi
  sleep 60
done
[ "$status" = 0 ] || notify "今天的线上数据没有备份成功"

# 图片。放好了存储的钥匙才做（DEPLOY.md“图片的备份”）；和数据库各管各的，一样不成不耽误另一样。
if [ -f ~/.011120-media-key ]; then
  node="$(ls -d ~/.nvm/versions/node/v*/bin/node 2>/dev/null | sort -V | tail -1)"
  "${node:-node}" --experimental-strip-types "$D/backend/scripts/backup-media.ts" ~/GE/011120-media || { status=1; notify "今天的图片没有备份成功"; }
fi
[ "$status" = 0 ]
