#!/usr/bin/env bash
# 每天的线上数据备份，由定时任务 local.011120.backup 运行。说明见 docs/manual/DEPLOY.md 的“备份和恢复”。
# 这个文件由 scripts/maintainer/setup-mac.sh 装到 ~/GE/011120-backup.sh，要改请改仓库里的这一份再重新运行它。
set -uo pipefail
D=~/GE/011120-deploy
DIR=~/GE/011120-backups
export PATH="/Applications/Postgres.app/Contents/Versions/17/bin:$PATH"   # pg_dump
echo "== $(date '+%Y-%m-%d %H:%M:%S')"
for try in 1 2 3 4 5; do
  ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-password)" bash "$D/backend/scripts/backup.sh" "$DIR" daily && exit 0
  [ "$try" = 5 ] || sleep 60
done
osascript -e 'display notification "今天的线上数据没有备份成功，原因见 ~/GE/011120-backups/daily.log" with title "011120 备份失败"' || true
exit 1
