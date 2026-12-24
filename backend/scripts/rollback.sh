#!/usr/bin/env bash
# 新版本有问题时，把线上换回上一个镜像。不用重新构建，两三分钟。
#
#   bash backend/scripts/rollback.sh              换回上一个版本（会先列出来，问一次）
#   bash backend/scripts/rollback.sh <镜像>       换成指定的镜像（registry.fly.io/…，从 fly releases --image 里抄）
# 最近一次发布没有成功时，不写镜像就不动手，只说明情况，写出每种情况该运行的命令。
# 可选：FLY=<fly 命令的路径>；DEPLOY_TO=staging 换的是试用环境。
#
# 只换代码，【不撤销迁移】：数据库留在新的结构上。迁移的规矩是不动旧代码还在用的东西，所以退一个版本能用；
# 要退更多，或者坏的就是迁移本身，看 DEPLOY.md 的“退回上一个版本”。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/../.."
FLY="${FLY:-fly}"
case "${DEPLOY_TO:-production}" in
  production) CONFIG=fly.toml ;;
  staging) CONFIG=fly.staging.toml ;;
  *) echo "DEPLOY_TO 只能是 production（不写就是它）或 staging。" >&2; exit 1 ;;
esac
APP="$(sed -n 's/^app = "\(.*\)"$/\1/p' "$CONFIG")"
URL="https://$APP.fly.dev/healthz"

IMAGE="${1:-}"
WHEN=""
if [ -z "$IMAGE" ]; then
  # 新的在前。跳过没部署成的，也跳过和现在同一个镜像的（只改了密钥也算一次发布）。
  # 写出五行：最近一次发布没有成功的话是第几次；最近成功的镜像，它是哪次发布；再往前一个镜像，它是哪次发布。
  FOUND="$("$FLY" releases -a "$APP" --image --json | node -e '
    const get = (release, name) => Object.entries(release ?? {}).find(([key]) => key.toLowerCase() === name)?.[1] ?? "";
    const all = JSON.parse(require("fs").readFileSync(0, "utf8")).sort((a, b) => get(b, "version") - get(a, "version"));
    const undone = release => /fail|interrupt|cancel|pending|running/i.test(get(release, "status"));
    const good = all.filter(release => get(release, "imageref") && !undone(release));
    const before = good.find(release => get(release, "imageref") !== get(good[0], "imageref"));
    const told = release => [get(release, "imageref"), release ? `（第 ${get(release, "version")} 次发布，${get(release, "createdat") || "时间不明"}）` : ""];
    console.log([undone(all[0]) ? get(all[0], "version") : "", ...told(good[0]), ...told(before)].join("\n"));')"
  { read -r UNDONE; read -r LAST; read -r LAST_WHEN; read -r IMAGE; read -r WHEN; } <<<"$FOUND" || true
  if [ -n "$UNDONE" ]; then
    # 新版本起不来时，Fly 让旧的接着跑。可是它也可能换上去以后才出错；没成功的还可能是退回本身，或者修坏版本的那一次。
    again() { echo "  ${DEPLOY_TO:+DEPLOY_TO=$DEPLOY_TO }bash backend/scripts/rollback.sh $1"; }
    {
      echo "最近一次发布（第 $UNDONE 次）没有成功，或者还没做完。没有动，先看线上是哪一版："
      echo "现在线上：$(curl -fsS --max-time 10 "$URL" 2>/dev/null || echo "没有回答")"
      echo "- 版本号是旧的：新的没有换上去，不用退。"
      if [ -n "$LAST" ]; then echo "- 版本号已经是新的，要换回旧的${LAST_WHEN}："; again "$LAST"; fi
      if [ -n "$IMAGE" ]; then echo "- 版本号是旧的，可是旧的也有问题，要换回它的前一个${WHEN}："; again "$IMAGE"; fi
    } >&2
    exit 1
  fi
  [ -n "$IMAGE" ] || { echo "没找到上一个镜像。运行 fly releases -a $APP --image 看一眼，把要换回的镜像写在命令后面。" >&2; exit 1; }
fi
case "$IMAGE" in "registry.fly.io/$APP"[:@]*) ;; *) echo "这不是 $APP 的镜像：$IMAGE" >&2; exit 1 ;; esac

echo "现在线上：$(curl -fsS --max-time 10 "$URL" 2>/dev/null || echo "没有回答")"
echo "换回镜像：$IMAGE $WHEN"
echo "只换代码，不撤销数据库的迁移。"
printf '确定就输入 yes：'
read -r sure || sure=""
[ "$sure" = yes ] || { echo "没有动。"; exit 1; }

"$FLY" deploy --ha=false -a "$APP" -c "$CONFIG" --image "$IMAGE"
for _ in $(seq 1 12); do
  answer="$(curl -fsS --max-time 10 "$URL" 2>/dev/null || true)"
  case "$answer" in *'"ok":true'*'"database":"UP"'*) echo "换好了。线上：$answer"; exit 0 ;; esac
  sleep 5
done
echo "换了镜像，但线上没有回答“数据库 UP”，最后一次回答：${answer:-（没有回答）}。看 fly logs -a ${APP}。" >&2
exit 1
