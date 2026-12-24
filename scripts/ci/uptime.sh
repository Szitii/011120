#!/usr/bin/env bash
# Is the API server up, and does it reach its database? Five tries over about four minutes: a deploy or a
# hiccup is over by then, so failing means somebody should look.
#   bash scripts/ci/uptime.sh https://…/healthz
set -euo pipefail
url="${1:?Usage: uptime.sh <address of /healthz>}"
answer=""
for try in 1 2 3 4 5; do
  answer="$(curl -sS --max-time 15 "$url" 2>&1 || true)"
  case "$answer" in *'"ok":true'*'"database":"UP"'*) echo "第 $try 次：$answer"; exit 0 ;; esac
  echo "第 $try 次没有好好回答：${answer:0:300}" >&2
  if [ "$try" -lt 5 ]; then sleep "${WAIT:-60}"; fi
done
echo "线上的服务器连着 5 次没有好好回答。看 docs/manual/DEPLOY.md 的“出事了先看哪里”。" >&2
exit 1
