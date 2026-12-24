#!/usr/bin/env bash
# 换电脑，在【旧电脑】上运行：把不在仓库里、又必须带走的东西打成一个加密的文件。
#
#   bash scripts/maintainer/pack.sh
#
# 带走的是：
#   ~/.011120-*            密钥文件（数据库管理员连接串、CONNECTION_SECRET_KEY 的留底、加密备份的钥匙等）
#   ~/GE/011120-backups/   每天的数据库备份（里面是用户的聊天、记忆和账号）
# 图片的备份（~/GE/011120-media/）不带：太大，而且新电脑上第一次备份会重新下载。
#   Claude 在这台电脑上为这个项目记的笔记（有的话）
#
# 密码在弹出的窗口里输入，不经过终端，也不会被保存。文件生成在 ~/GE/，
# 用隔空投送或 U 盘传到新电脑，不要经过聊天软件和网盘。新电脑上用 unpack.sh 解开。
set -euo pipefail
umask 077

FROM_STDIN=0   # --passphrase-stdin：密码从标准输入读，只给自动测试用
[ "${1:-}" = "--passphrase-stdin" ] && FROM_STDIN=1

ask() {   # $1 = 窗口里的提示
  osascript - "$1" <<'EOS'
on run argv
  set r to display dialog (item 1 of argv) default answer "" with hidden answer with title "011120 换电脑" buttons {"取消", "好"} default button "好" cancel button "取消"
  return text returned of r
end run
EOS
}

cd "$HOME"
items=()
secrets=0
names=""
for f in .011120-*; do
  if [ -f "$f" ]; then items+=("$f"); secrets=$((secrets + 1)); names="$names ~/$f"; fi
done
dumps=0
if [ -d GE/011120-backups ]; then
  items+=("GE/011120-backups")
  dumps="$(ls GE/011120-backups/data-*.dump GE/011120-backups/data-*.dump.enc 2>/dev/null | wc -l | tr -d ' ' || true)"
  # 加密的备份离了钥匙就是废纸：宁可现在停下。
  if ls GE/011120-backups/data-*.dump.enc >/dev/null 2>&1 && [ ! -s .011120-backup-key ]; then
    echo "~/GE/011120-backups/ 里有加密的备份，但没有钥匙 ~/.011120-backup-key：先把另存的那一份放回来，再打包。" >&2
    exit 1
  fi
fi
[ "${#items[@]}" -gt 0 ] || { echo "这台电脑上没有 ~/.011120-* 也没有 ~/GE/011120-backups/：没有要带走的东西。" >&2; exit 1; }

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
staged=(MANIFEST.txt)
notes=0
for d in "$HOME"/.claude/projects/*-GE/memory "$HOME"/.claude/projects/*-GE-011120*/memory; do
  [ -d "$d" ] || continue
  key="$(basename "$(dirname "$d")")"
  mkdir -p "$stage/claude-notes/$key"
  cp -pR "$d/." "$stage/claude-notes/$key/"
  notes=$((notes + 1))
done
[ "$notes" -gt 0 ] && staged+=(claude-notes)
{
  echo "来自：$(scutil --get ComputerName 2>/dev/null || hostname)"
  echo "时间：$(date '+%Y-%m-%d %H:%M')"
  echo "密钥文件：$secrets 个；备份：$dumps 个；Claude 的笔记：$notes 处"
} > "$stage/MANIFEST.txt"

if [ "$FROM_STDIN" = 1 ]; then
  IFS= read -r pass
else
  pass="$(ask "给这个包设一个密码（至少 8 位）。新电脑上解开时要输入同一个。")" || { echo "取消了，什么都没有生成。" >&2; exit 1; }
  again="$(ask "再输入一次，确认没有打错。")" || { echo "取消了，什么都没有生成。" >&2; exit 1; }
  [ "$pass" = "$again" ] || { echo "两次输入的密码不一样，什么都没有生成。重新运行一次。" >&2; exit 1; }
fi
[ "${#pass}" -ge 8 ] || { echo "密码太短（至少 8 位），什么都没有生成。" >&2; exit 1; }

mkdir -p "$HOME/GE"
out="$HOME/GE/011120-migration-$(date +%Y%m%d-%H%M).enc"
crypt() { /usr/bin/openssl enc -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 "$@" -pass fd:3 3< <(printf '%s' "$pass"); }
# 没写完的备份（*.part）不带。
COPYFILE_DISABLE=1 tar -czf - --exclude '*.part' -C "$stage" "${staged[@]}" -C "$HOME" "${items[@]}" | crypt -salt -out "$out.part"
# 能用同一个密码解开、读得出目录才算数。
entries="$(crypt -d -in "$out.part" | tar -tzf - | wc -l | tr -d ' ')"
[ "$entries" -gt 1 ] || { rm -f "$out.part"; echo "打出来的包读不回来，没有保留。" >&2; exit 1; }
mv "$out.part" "$out"

echo "打好了：${out}（$(du -h "$out" | cut -f1 | tr -d ' ')）"
echo "  密钥文件 $secrets 个：$names"
echo "  数据库备份 $dumps 个"
echo "  Claude 的笔记 $notes 处"
echo
echo "下一步：用隔空投送（或 U 盘）把这个文件传到新电脑，在新电脑上运行"
echo "  bash ~/GE/011120/scripts/maintainer/unpack.sh"
echo "新电脑确认能备份、能部署之后，再删这个文件、清这台旧电脑（docs/manual/DEPLOY.md“换一台电脑”）。"
if [ "$FROM_STDIN" = 0 ]; then open -R "$out" 2>/dev/null || true; fi
