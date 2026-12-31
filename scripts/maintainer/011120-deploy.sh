#!/usr/bin/env bash
# 发新版本：bash ~/GE/011120-deploy.sh。说明见 docs/manual/DEPLOY.md 的“平时要做的”。
# 这个文件由 scripts/maintainer/setup-mac.sh 装到 ~/GE/011120-deploy.sh，要改请改仓库里的这一份再重新运行它。
set -euo pipefail
umask 022                                 # 取下来的文件要让镜像里的 node 用户也读得到；备份自己另设 077
D=~/GE/011120-deploy                      # 部署专用的一份仓库，永远停在 origin/main
git -C "$D" fetch -q origin && git -C "$D" checkout -q --detach origin/main
export PATH="/Applications/Postgres.app/Contents/Versions/17/bin:$PATH"   # psql、pg_dump
ADMIN_DB="$(grep -m1 '^postgres' ~/.011120-password)" BACKUP_DIR=~/GE/011120-backups FLY=~/.fly/bin/fly \
  exec bash "$D/backend/scripts/deploy.sh"
