#!/usr/bin/env bash
# 把一台 Mac 配成这个项目能用的电脑：装工具、装依赖、摆好部署和备份要用的东西。
# 可以重复运行：已经有的跳过，缺的补上。不需要管理员密码，不装 Homebrew，也不装 Docker。
#
#   bash scripts/maintainer/setup-mac.sh           缺什么装什么
#   bash scripts/maintainer/setup-mac.sh --check   只看缺什么，什么都不改（有缺的时退出码是 1）
#   bash scripts/maintainer/setup-mac.sh --login   登录 GitHub 和 Fly、打开 Tailscale（要人在浏览器里点确认），然后补齐剩下的
#
# 仓库要放在 ~/GE/011120：部署和备份脚本里写的是这个位置。
# 换电脑的整个顺序见 docs/manual/DEPLOY.md 的“换一台电脑”。
set -euo pipefail

NODE_MAJOR=24
PG_MAJOR=17                  # 和线上数据库、CI 用的大版本一致；改它时两个 011120-*.sh 里的路径也要改
NVM_VERSION=v0.42.0          # nvm 的安装脚本固定用这个版本，要升级改这里
API_APP=companion-social-api
LABEL=local.011120.backup    # 每天备份的定时任务

GE="$HOME/GE"
REPO="$GE/011120"
DEPLOY="$GE/011120-deploy"
BACKUPS="$GE/011120-backups"
APPS="${APPS_DIR:-/Applications}"    # 只有测试这个脚本时才指到别处
PG_BIN="$APPS/Postgres.app/Contents/Versions/$PG_MAJOR/bin"
LOCAL_BIN="$HOME/.local/bin"
FLY="$HOME/.fly/bin/fly"
ZSHRC="$HOME/.zshrc"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

MODE=install
case "${1:-}" in
  "") ;;
  --check) MODE=check ;;
  --login) MODE=login ;;
  *) echo "用法：setup-mac.sh [--check|--login]" >&2; exit 2 ;;
esac

[ "$(uname -s)" = Darwin ] || { echo "这个脚本只管 Mac。" >&2; exit 2; }
if [ "$(cd "$HERE/../.." && pwd -P)" != "$(cd "$REPO" 2>/dev/null && pwd -P || true)" ]; then
  echo "仓库要放在 ~/GE/011120，现在这一份在 $(cd "$HERE/../.." && pwd)。" >&2
  echo "挪过去再运行：mkdir -p ~/GE && mv '$(cd "$HERE/../.." && pwd)' ~/GE/011120" >&2
  exit 2
fi

. "$HERE/../../backend/scripts/ops-lib.sh"    # 备份用的钥匙（make_backup_key）

MISSING=0
TODO=""
step() { printf '\n%s\n' "$1"; }
ok()   { printf '  ✓ %s\n' "$1"; }
did()  { printf '  + %s\n' "$1"; }
miss() { printf '  ✗ %s\n' "$1"; MISSING=$((MISSING + 1)); }
todo() { TODO="${TODO}  - $1"$'\n'; }
installing() { [ "$MODE" = install ]; }
die()  { echo "$1" >&2; exit 1; }

TMP="$(mktemp -d)"
MOUNTED=""
detach() {
  hdiutil detach "$1" >/dev/null 2>&1 || diskutil eject "$1" >/dev/null 2>&1
  MOUNTED=""
}
attach() {   # $1 = 磁盘映像，$2 = 挂在哪个目录
  hdiutil attach -nobrowse -readonly -mountpoint "$2" "$1" >/dev/null 2>&1 ||
    diskutil image attach --mountOptions nobrowse --readOnly --mountPoint "$2" "$1" >/dev/null
  MOUNTED="$2"
}
cleanup() {
  if [ -n "$MOUNTED" ]; then detach "$MOUNTED" || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT

fetch() { curl -fsSL --proto '=https' --retry 3 -o "$2" "$1"; }
# 开发者的签名有效，并且通过了 Apple 的公证：下载来的应用先过这一关再装。
signed_app() { codesign --verify --deep --strict "$1" 2>/dev/null && spctl --assess --type execute "$1" 2>/dev/null; }
find_gh() {
  if command -v gh >/dev/null 2>&1; then command -v gh
  elif [ -x "$LOCAL_BIN/gh" ]; then echo "$LOCAL_BIN/gh"
  fi
}
# 把已经装好的 Node 放进 PATH；版本够新时返回成功。
load_node() {
  if [ -s "$HOME/.nvm/nvm.sh" ]; then
    local bin
    bin="$(NVM_DIR="$HOME/.nvm" bash -c '. "$NVM_DIR/nvm.sh" --no-use >/dev/null 2>&1; nvm which '"$NODE_MAJOR"' 2>/dev/null' || true)"
    if [ -n "$bin" ] && [ -x "$bin" ]; then PATH="$(dirname "$bin"):$PATH"; fi
  fi
  command -v node >/dev/null 2>&1 && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge "$NODE_MAJOR" ]
}

if [ "$MODE" = login ]; then
  GH="$(find_gh)"
  [ -n "$GH" ] && [ -x "$FLY" ] || die "先运行不带参数的 setup-mac.sh 把工具装上。"
  if ! "$GH" auth status >/dev/null 2>&1; then
    "$GH" auth login --hostname github.com --git-protocol https --web
  fi
  "$GH" auth setup-git
  if ! "$FLY" auth whoami >/dev/null 2>&1; then
    "$FLY" auth login
  fi
  if [ -d "$APPS/Tailscale.app" ]; then
    open "$APPS/Tailscale.app"
    echo "Tailscale 已打开：在它的窗口里允许添加 VPN 配置，然后用管理员名单里的账号登录。"
  fi
  exec bash "$0"
fi

# ───────────────────────── 工具 ─────────────────────────

step "Node $NODE_MAJOR"
if load_node; then
  ok "Node $(node -v)（$(command -v node)）"
elif installing; then
  export NVM_DIR="$HOME/.nvm"
  mkdir -p "$NVM_DIR"
  touch "$ZSHRC"
  if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    fetch "https://raw.githubusercontent.com/nvm-sh/nvm/$NVM_VERSION/install.sh" "$TMP/nvm-install.sh"
    PROFILE="$ZSHRC" bash "$TMP/nvm-install.sh" >/dev/null 2>&1
  fi
  bash -c '. "$NVM_DIR/nvm.sh" --no-use; nvm install '"$NODE_MAJOR"' >/dev/null 2>&1 && nvm alias default '"$NODE_MAJOR"' >/dev/null' ||
    die "Node $NODE_MAJOR 没装上：手动运行 nvm install $NODE_MAJOR 看原因。"
  load_node || die "Node $NODE_MAJOR 装了但找不到。"
  did "装了 Node $(node -v)（用 nvm，在 ~/.nvm）"
else
  miss "没有 Node $NODE_MAJOR"
fi

step "PostgreSQL $PG_MAJOR 的命令（psql、pg_dump、pg_restore）"
if [ -x "$PG_BIN/pg_dump" ]; then
  ok "$("$PG_BIN/pg_dump" --version)"
elif [ -e "$APPS/Postgres.app" ]; then
  miss "Postgres.app 已经装了，但里面没有 PostgreSQL $PG_MAJOR"
  todo "从 https://postgresapp.com/downloads.html 下载带 PostgreSQL $PG_MAJOR 的 Postgres.app，换掉“应用程序”里的那个"
elif installing; then
  # 发布页上有只带最新版的包和带多个大版本的包：挑带 $PG_MAJOR 的里面最小的那个。
  url="$(curl -fsSL https://api.github.com/repos/PostgresApp/PostgresApp/releases/latest |
    grep -o '"browser_download_url": *"[^"]*\.dmg"' | sed 's/.*"\(https[^"]*\)"/\1/' |
    grep -E -- "-$PG_MAJOR(-[0-9-]+)?\.dmg\$" | awk '{ print length($0), $0 }' | sort -n | head -1 | cut -d' ' -f2- || true)"
  [ -n "$url" ] || die "Postgres.app 的发布页上没找到带 PostgreSQL $PG_MAJOR 的安装包：到 https://postgresapp.com/downloads.html 手动下载。"
  fetch "$url" "$TMP/Postgres.dmg"
  mkdir -p "$TMP/pg"
  attach "$TMP/Postgres.dmg" "$TMP/pg"
  signed_app "$TMP/pg/Postgres.app" || die "下载的 Postgres.app 签名不对，没有安装。"
  ditto "$TMP/pg/Postgres.app" "$APPS/Postgres.app"
  detach "$TMP/pg"
  rm -f "$TMP/Postgres.dmg"
  [ -x "$PG_BIN/pg_dump" ] || die "Postgres.app 装了，但里面没有 PostgreSQL ${PG_MAJOR}。"
  did "装了 Postgres.app（$("$PG_BIN/pg_dump" --version)）"
else
  miss "没有 Postgres.app"
fi

step "fly（部署和看线上机器）"
if [ -x "$FLY" ]; then
  ok "$("$FLY" version | cut -d' ' -f1-2)"
elif installing; then
  fetch https://fly.io/install.sh "$TMP/fly-install.sh"
  sh "$TMP/fly-install.sh" --non-interactive >/dev/null 2>&1 || die "fly 没装上。"
  did "装了 $("$FLY" version | cut -d' ' -f1-2)（在 ~/.fly/bin）"
else
  miss "没有 fly"
fi

step "gh（推送代码、开 PR）"
GH="$(find_gh)"
if [ -n "$GH" ]; then
  ok "$("$GH" --version | head -1)"
elif installing; then
  tag="$(curl -fsSL https://api.github.com/repos/cli/cli/releases/latest | sed -n 's/.*"tag_name": *"\(v[^"]*\)".*/\1/p' | head -1)"
  [ -n "$tag" ] || die "没查到 gh 的最新版本。"
  case "$(uname -m)" in arm64) arch=arm64 ;; *) arch=amd64 ;; esac
  zip="gh_${tag#v}_macOS_${arch}.zip"
  fetch "https://github.com/cli/cli/releases/download/$tag/$zip" "$TMP/$zip"
  fetch "https://github.com/cli/cli/releases/download/$tag/gh_${tag#v}_checksums.txt" "$TMP/gh-sums.txt"
  (cd "$TMP" && grep " $zip\$" gh-sums.txt | shasum -a 256 -c - >/dev/null) || die "gh 的安装包校验值不对，没有安装。"
  ditto -x -k "$TMP/$zip" "$TMP/gh"
  mkdir -p "$LOCAL_BIN"
  install -m 755 "$TMP/gh/${zip%.zip}/bin/gh" "$LOCAL_BIN/gh"
  GH="$LOCAL_BIN/gh"
  did "装了 $("$GH" --version | head -1)（在 ~/.local/bin）"
else
  miss "没有 gh"
fi

step "Tailscale（管理后台只在它的网络里打得开）"
if [ -d "$APPS/Tailscale.app" ]; then
  ok "Tailscale 已安装"
elif installing; then
  name="$(curl -fsSL 'https://pkgs.tailscale.com/stable/?mode=json&os=macos' | tr -d '\n ' |
    sed -n 's/.*"universal":"\(Tailscale-[^"]*-macos\.zip\)".*/\1/p')"
  [ -n "$name" ] || die "没查到 Tailscale 的安装包。"
  fetch "https://pkgs.tailscale.com/stable/$name" "$TMP/tailscale.zip"
  ditto -x -k "$TMP/tailscale.zip" "$TMP/tailscale"
  signed_app "$TMP/tailscale/Tailscale.app" || die "下载的 Tailscale 签名不对，没有安装。"
  ditto "$TMP/tailscale/Tailscale.app" "$APPS/Tailscale.app"
  did "装了 Tailscale（${name}）"
else
  miss "没有 Tailscale"
fi

step "新开的终端里找得到这些命令（~/.zshrc）"
RC_CHANGED=0
RC_MISSING=0
ensure_rc() {   # $1 = 认得出“已经配过”的字样，后面是要加的行
  local mark="$1"
  shift
  if grep -qF -- "$mark" "$ZSHRC" 2>/dev/null; then return 0; fi
  if ! installing; then RC_MISSING=1; return 0; fi
  { printf '\n'; printf '%s\n' "$@"; } >> "$ZSHRC"
  RC_CHANGED=1
}
ensure_rc '.local/bin' 'export PATH="$HOME/.local/bin:$PATH"'
ensure_rc 'FLYCTL_INSTALL' '# Fly.io CLI (fly)' 'export FLYCTL_INSTALL="$HOME/.fly"' 'export PATH="$FLYCTL_INSTALL/bin:$PATH"'
ensure_rc 'Postgres.app/Contents/Versions' "# PostgreSQL $PG_MAJOR command-line tools from Postgres.app (psql, pg_dump, pg_restore)" \
  "export PATH=\"/Applications/Postgres.app/Contents/Versions/$PG_MAJOR/bin:\$PATH\""
if [ "$RC_MISSING" = 1 ]; then miss "~/.zshrc 里还没有 gh、fly 或 PostgreSQL 的路径"
elif [ "$RC_CHANGED" = 1 ]; then did "在 ~/.zshrc 里加了路径（新开的终端生效）"
else ok "路径都在"
fi

# ───────────────────────── 仓库 ─────────────────────────

step "依赖"
fresh() { [ -f "$1/node_modules/.package-lock.json" ] && [ ! "$1/package-lock.json" -nt "$1/node_modules/.package-lock.json" ]; }
for dir in "$REPO" "$REPO/frontend"; do
  label="${dir#"$GE"/}"
  if fresh "$dir"; then
    ok "$label 的依赖是最新的"
  elif installing && command -v npm >/dev/null 2>&1; then
    # 和 CI 一样不运行依赖自带的安装脚本。
    (cd "$dir" && npm ci --ignore-scripts >"$TMP/npm.log" 2>&1) || { tail -20 "$TMP/npm.log" >&2; die "$label 的依赖没装上。"; }
    did "装了 $label 的依赖"
  else
    miss "$label 的依赖没装，或者比 package-lock.json 旧"
  fi
done

step "前端连线上测试环境的配置（frontend/.env）"
if [ -f "$REPO/frontend/.env" ]; then
  ok "frontend/.env 已经有"
elif installing; then
  cp "$REPO/frontend/.env.example" "$REPO/frontend/.env"
  did "从 frontend/.env.example 复制了一份"
else
  miss "没有 frontend/.env"
fi

step "部署专用的那份仓库（~/GE/011120-deploy，永远停在 origin/main）"
if git -C "$DEPLOY" rev-parse --git-dir >/dev/null 2>&1; then
  # 每天的备份运行的是这一份里的脚本：对齐到最新的 main，备份脚本的改动不用等下次部署才生效。
  if ! installing; then
    ok "已经有"
  elif git -C "$DEPLOY" fetch -q origin && git -C "$DEPLOY" checkout -q --detach origin/main; then
    ok "已经有，对齐到了 origin/main"
  else
    miss "已经有，但没能对齐到 origin/main（断网，或者里面有改动）：每天的备份还在用旧的脚本，可能没有加密"
    todo "看看上面 git 说了什么，解决以后再运行一次本脚本"
  fi
elif installing; then
  git -C "$REPO" fetch -q origin
  git -C "$REPO" worktree add -q --detach "$DEPLOY" origin/main
  did "建好了"
else
  miss "没有"
fi

step "加密备份用的钥匙（~/.011120-backup-key）"
# 要在装备份脚本之前：装上的新脚本没有钥匙就不备份。
case "$(backup_key_state "$BACKUPS")" in
  have)
    if installing; then chmod 600 "$HOME/.011120-backup-key"; fi
    ok "已经有。它要在密码管理器里另存一份：电脑和钥匙一起丢了，备份就谁也打不开" ;;
  lost)
    miss "没有钥匙，而 ~/GE/011120-backups/ 里已经有加密的备份"
    todo "把另存的那份钥匙放回 ~/.011120-backup-key（不要新建一把：以前的备份会打不开）" ;;
  wait)
    miss "还没有（先把旧电脑的东西带过来；里面没有钥匙的话，再运行一次本脚本会生成）" ;;
  none)
    if installing; then
      make_backup_key || die "钥匙没有生成：看看 ~/.011120-backup-key 是不是一个空文件，是就删掉它再运行。"
      did "生成了一把新的"
      todo "【要紧】把加密备份的钥匙另存一份：运行 pbcopy < ~/.011120-backup-key，粘贴进密码管理器，再运行 pbcopy < /dev/null 清掉剪贴板。这台电脑坏了的时候，没有它，放在别处的备份也打不开"
    else
      miss "没有（备份现在没有加密）"
    fi ;;
esac

step "部署和备份的两个脚本（放在仓库外面的 ~/GE/）"
for name in 011120-deploy.sh 011120-backup.sh; do
  if cmp -s "$HERE/$name" "$GE/$name"; then
    ok "~/GE/$name"
  elif installing; then
    install -m 700 "$HERE/$name" "$GE/$name"
    did "装了 ~/GE/${name}（内容来自 scripts/maintainer/${name}）"
  else
    miss "~/GE/$name 没有，或者和仓库里的不一样"
  fi
done

# ───────────────── 不在仓库里、要从旧电脑带过来的东西 ─────────────────

step "从旧电脑带过来的东西（旧电脑上 pack.sh，这台电脑上 unpack.sh）"
HAVE_PASSWORD=0
if [ -f "$HOME/.011120-password" ]; then
  HAVE_PASSWORD=1
  if installing; then chmod 600 "$HOME/.011120-password"; fi
  ok "~/.011120-password（数据库管理员连接串：备份和部署要用）"
else
  miss "~/.011120-password（数据库管理员连接串：没有它不能备份、不能部署）"
fi
if [ -f "$HOME/.011120-connection-key" ]; then
  if installing; then chmod 600 "$HOME/.011120-connection-key"; fi
  ok "~/.011120-connection-key（CONNECTION_SECRET_KEY 的留底）"
else
  miss "~/.011120-connection-key（CONNECTION_SECRET_KEY 的留底：平时用不到，线上那份丢了时靠它）"
fi
dumps="$(ls "$BACKUPS"/data-*.dump "$BACKUPS"/data-*.dump.enc 2>/dev/null | wc -l | tr -d ' ' || true)"
if [ "${dumps:-0}" -gt 0 ]; then
  newest="$(ls "$BACKUPS"/data-*.dump "$BACKUPS"/data-*.dump.enc 2>/dev/null | sort | tail -1 || true)"    # 文件名里是时间，按名字排最后的就是最新的
  if backup_is_recent "$newest"; then
    ok "~/GE/011120-backups/：$dumps 个备份，最新的是 $(basename "$newest")"
  else
    miss "~/GE/011120-backups/：$dumps 个备份，但最新的是 $(basename "$newest")，超过 48 小时了：每天的备份停了"
    todo "看 ~/GE/011120-backups/daily.log 最后写了什么，再手动备份一次：bash ~/GE/011120-backup.sh"
  fi
else
  miss "~/GE/011120-backups/ 里还没有备份"
fi
if [ "$HAVE_PASSWORD" = 0 ]; then
  todo "在旧电脑上运行 bash ~/GE/011120/scripts/maintainer/pack.sh，把生成的文件用隔空投送传过来，在这台电脑上运行 unpack.sh，再运行一次本脚本"
fi

step "这台电脑的磁盘加密（文件保险箱）"
case "$(fdesetup status 2>/dev/null || true)" in
  *"FileVault is On"*) ok "开着" ;;
  *)
    miss "没有开：电脑丢了，里面的密钥和备份就能被读出来"
    todo "打开“系统设置 → 隐私与安全性 → 文件保险箱”" ;;
esac

step "图片的备份（可选）"
if [ -f "$HOME/.011120-media-key" ]; then
  if installing; then chmod 600 "$HOME/.011120-media-key"; fi
  ok "有存储的钥匙，每天和数据库一起备份"
else
  ok "没有放存储的钥匙，图片没有备份。要备份见 DEPLOY.md“图片的备份”"
fi

step "每天 20:00 的备份（定时任务 ${LABEL}）"
if launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1 && [ -f "$PLIST" ]; then
  ok "已经装上"
elif [ "$HAVE_PASSWORD" = 0 ]; then
  miss "还没装：要先有 ~/.011120-password，否则每天都会失败并弹通知"
elif ! [ -x "$PG_BIN/pg_dump" ] || ! [ -f "$GE/011120-backup.sh" ]; then
  miss "还没装：先把上面缺的补齐"
elif installing; then
  mkdir -p "$BACKUPS" "$(dirname "$PLIST")"
  chmod 700 "$BACKUPS"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$GE/011120-backup.sh</string></array>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>20</integer><key>Minute</key><integer>0</integer></dict>
  <key>StandardOutPath</key><string>$BACKUPS/daily.log</string>
  <key>StandardErrorPath</key><string>$BACKUPS/daily.log</string>
</dict>
</plist>
EOF
  plutil -lint "$PLIST" >/dev/null
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  launchctl kickstart "gui/$(id -u)/$LABEL"
  did "装上了，并让它立刻跑一次：过一两分钟看 ~/GE/011120-backups/daily.log 最后有没有“备份完成”"
else
  miss "还没装"
fi

# ───────────────────────── 登录 ─────────────────────────

step "登录"
GH_IN=0
if [ -n "$GH" ] && "$GH" auth status >/dev/null 2>&1; then
  GH_IN=1
  ok "GitHub：$("$GH" api user --jq .login 2>/dev/null || echo 已登录)"
else
  miss "GitHub 还没登录（不能推送代码、开 PR）"
fi
FLY_IN=0
if [ -x "$FLY" ] && "$FLY" auth whoami >/dev/null 2>&1; then
  FLY_IN=1
  if "$FLY" status -a "$API_APP" >/dev/null 2>&1; then
    ok "Fly：看得到 ${API_APP}（能部署）"
  else
    miss "Fly：登录了，但看不到 ${API_APP}（这个账号没有权限？）"
  fi
else
  miss "Fly 还没登录（不能部署、看不了线上日志）"
fi
if [ "$GH_IN" = 0 ] || [ "$FLY_IN" = 0 ]; then
  todo "登录 GitHub 和 Fly：bash ~/GE/011120/scripts/maintainer/setup-mac.sh --login（会给一个码或打开浏览器，在浏览器里点确认）"
fi
admin="$(curl -s -m 5 -o /dev/null -w '%{http_code}' http://companion-admin/ 2>/dev/null || true)"
if [ -n "$admin" ] && [ "$admin" != 000 ]; then
  ok "Tailscale：连得上管理后台（http://companion-admin/）"
else
  miss "Tailscale：连不上管理后台 http://companion-admin/"
  todo "打开 Tailscale，允许它添加 VPN 配置，用管理员名单里的账号登录"
fi

step "提交代码时的署名"
if [ -n "$(git -C "$REPO" config user.email || true)" ]; then
  ok "$(git -C "$REPO" config user.name) <$(git -C "$REPO" config user.email)>"
elif installing && [ "$GH_IN" = 1 ]; then
  # 用 GitHub 给每个账号的 noreply 邮箱：提交记在这个账号名下，又不公开真实邮箱。只写进这一个仓库。
  git -C "$REPO" config user.name "$("$GH" api user --jq .login)"
  git -C "$REPO" config user.email "$("$GH" api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
  did "设成了 $(git -C "$REPO" config user.name) <$(git -C "$REPO" config user.email)>（只对这个仓库）"
else
  miss "还没设（登录 GitHub 后再运行一次本脚本会自动设）"
fi

if [ -n "$TODO" ]; then
  printf '\n还要人做的事：\n%s' "$TODO"
elif [ "$MISSING" -gt 0 ]; then
  printf '\n还有 %s 项没齐（上面带 ✗ 的），再运行一次本脚本试试。\n' "$MISSING"
else
  printf '\n都齐了。\n'
fi
if [ "$MODE" = check ] && [ "$MISSING" -gt 0 ]; then exit 1; fi
