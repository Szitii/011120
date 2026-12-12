#!/usr/bin/env bash
# 把 GitHub 上 main 的最新代码部署到线上的 API 服务器（Fly）。
# 用法（在一份停在 origin/main 上、没有改动的仓库里）：
#   ADMIN_DB=<管理员连接串> BACKUP_DIR=<备份目录> bash backend/scripts/deploy.sh
# 可选：FLY=<fly 命令的路径>；BACKUP=skip 跳过备份（只在备份本身坏了、又必须马上部署时用）。
#
# 顺序，任何一步出错就停下：
#   1. 确认要部署的就是 GitHub 的 main，版本号没有被别的提交用过。到这里什么都还没动。
#   2. 备份线上数据库（backup.sh）。
#   3. 补执行还没执行的迁移（migrate.sh）。
#   4. 部署（fly deploy）。新服务器通过健康检查后才接请求，旧的随后停掉（fly.toml 的 bluegreen）。
#   5. 确认线上回答的是这个版本、连得上数据库；给这次的提交打版本标签。
set -euo pipefail
: "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
: "${BACKUP_DIR:?先设置 BACKUP_DIR（备份放在哪个目录）}"
FLY="${FLY:-fly}"
APP=companion-social-api
URL="https://$APP.fly.dev/healthz"
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../.."

git fetch -q origin --tags
HEAD_COMMIT="$(git rev-parse HEAD)"
if [ "$HEAD_COMMIT" != "$(git rev-parse origin/main)" ] || [ -n "$(git status --porcelain)" ]; then
  echo "这份仓库不是干净的 origin/main：只部署已经合并进 main 的代码。" >&2
  exit 1
fi
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json | head -1)"
TAG="v$VERSION"
if git rev-parse -q --verify "refs/tags/$TAG" >/dev/null && [ "$(git rev-parse "$TAG^{commit}")" != "$HEAD_COMMIT" ]; then
  echo "版本号 $TAG 已经用在别的提交上了：先在 package.json 里把版本号改大，合并后再部署。" >&2
  exit 1
fi
echo "要部署的版本：$TAG $(git log --oneline -1)"

if [ "${BACKUP:-}" = "skip" ]; then
  echo "跳过了备份（BACKUP=skip）。"
else
  bash "$HERE/backup.sh" "$BACKUP_DIR" "before-$VERSION"
fi

bash "$HERE/migrate.sh"

"$FLY" deploy --ha=false -a "$APP"

# 新服务器接手后，线上回答的应该就是这个版本，并且连得上数据库。
ok=0
for _ in $(seq 1 12); do
  answer="$(curl -fsS --max-time 10 "$URL" || true)"
  case "$answer" in
    *"\"version\":\"$VERSION\""*"\"database\":\"UP\""*) echo "线上：$answer"; ok=1; break ;;
  esac
  sleep 5
done
if [ "$ok" != "1" ]; then
  echo "部署命令成功了，但线上没有回答“版本 ${VERSION}、数据库 UP”，最后一次回答：${answer:-（没有回答）}" >&2
  echo "先看 fly logs -a $APP 和 fly status -a ${APP}。没有打版本标签。" >&2
  exit 1
fi
if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null; then
  git tag "$TAG" "$HEAD_COMMIT"
  git push -q origin "$TAG"
  echo "打了标签 ${TAG}。"
fi
echo "部署完成。"
