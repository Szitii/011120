#!/usr/bin/env bash
# 换电脑，在【新电脑】上运行：解开 pack.sh 打的包，把里面的东西放回原位。
#
#   bash scripts/maintainer/unpack.sh [包的路径]
#
# 不给路径时，在“下载”、桌面和 ~/GE 里找最新的 011120-migration-*.enc。
# 这台电脑上已经有、而且内容不一样的文件不会被覆盖：脚本会说是哪一个，由人决定留哪份。
set -euo pipefail
umask 077

FROM_STDIN=0   # --passphrase-stdin：密码从标准输入读，只给自动测试用
if [ "${1:-}" = "--passphrase-stdin" ]; then FROM_STDIN=1; shift; fi

src="${1:-}"
if [ -z "$src" ]; then
  src="$(ls -t "$HOME"/Downloads/011120-migration-*.enc "$HOME"/Desktop/011120-migration-*.enc "$HOME"/GE/011120-migration-*.enc 2>/dev/null | head -1 || true)"
fi
[ -n "$src" ] && [ -f "$src" ] || { echo "没找到包。把旧电脑传来的 011120-migration-….enc 放进 ~/GE，或者把路径写在命令后面。" >&2; exit 1; }
echo "解开：$src"

ask() {   # $1 = 窗口里的提示
  osascript - "$1" <<'EOS'
on run argv
  set r to display dialog (item 1 of argv) default answer "" with hidden answer with title "011120 换电脑" buttons {"取消", "好"} default button "好" cancel button "取消"
  return text returned of r
end run
EOS
}
if [ "$FROM_STDIN" = 1 ]; then
  IFS= read -r pass
else
  pass="$(ask "输入在旧电脑上给这个包设的密码。")" || { echo "取消了，什么都没有改动。" >&2; exit 1; }
fi

stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
/usr/bin/openssl enc -d -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 -in "$src" -out "$stage/bundle.tgz" -pass fd:3 3< <(printf '%s' "$pass") 2>/dev/null &&
  tar -tzf "$stage/bundle.tgz" > "$stage/list" 2>/dev/null ||
  { echo "解不开：密码不对，或者文件在传的过程中坏了。什么都没有改动。" >&2; exit 1; }

# 包里只应该有这几样，路径也只应该落在这几个地方。
if grep -q -E '(^/|(^|/)\.\.(/|$))' "$stage/list" ||
   grep -v -E '^(MANIFEST\.txt|\.011120-[A-Za-z0-9._-]+|GE/011120-backups(/.*)?|claude-notes(/.*)?)$' "$stage/list" | grep -q .; then
  echo "包里有不认识的东西，没有解开。它是 pack.sh 打的吗？" >&2
  exit 1
fi
mkdir "$stage/x"
tar -xzf "$stage/bundle.tgz" -C "$stage/x"
rm -f "$stage/bundle.tgz"
sed 's/^/  /' "$stage/x/MANIFEST.txt"

conflict=0
echo "密钥文件："
for f in "$stage/x"/.011120-*; do
  [ -f "$f" ] || continue
  name="$(basename "$f")"
  if [ ! -e "$HOME/$name" ]; then
    install -m 600 "$f" "$HOME/$name"
    echo "  + ~/$name"
  elif cmp -s "$f" "$HOME/$name"; then
    chmod 600 "$HOME/$name"
    echo "  ✓ ~/${name}（这台电脑上已经有，内容一样）"
  else
    echo "  ✗ ~/${name}：这台电脑上已经有，而且和带来的不一样，没有覆盖"
    if [ "$name" = .011120-backup-key ]; then echo "    （旧备份只有带来的那把打得开：两把都留着，把这台电脑上的那把改名）"; fi
    conflict=1
  fi
done

if [ -d "$stage/x/GE/011120-backups" ]; then
  dest="$HOME/GE/011120-backups"
  mkdir -p "$dest"
  chmod 700 "$dest"
  added=0
  kept=0
  for f in "$stage/x/GE/011120-backups"/*; do
    [ -f "$f" ] || continue
    if [ -e "$dest/$(basename "$f")" ]; then
      kept=$((kept + 1))
    else
      cp -p "$f" "$dest/"    # 保留原来的时间：备份按时间满 30 天删除
      added=$((added + 1))
    fi
  done
  echo "数据库备份：放进 ~/GE/011120-backups/ $added 个文件，$kept 个这台电脑上已经有、没有动"
fi

if [ -d "$stage/x/claude-notes" ]; then
  notes="$HOME/GE/011120-claude-notes-from-old-mac"
  rm -rf "$notes"
  cp -pR "$stage/x/claude-notes" "$notes"
  echo "Claude 的旧笔记：放在 ${notes}/。让这台电脑上的 Claude 读一遍，把还成立的记进它自己的记忆，然后删掉这个目录。"
fi

echo
if [ "$conflict" = 1 ]; then
  echo "有文件没有覆盖（上面带 ✗ 的）。确定要用带来的那份时，先把这台电脑上的那个改名，再运行一次。" >&2
  exit 1
fi
echo "放好了。下一步：bash ~/GE/011120/scripts/maintainer/setup-mac.sh（装上每天的备份并立刻跑一次）。"
echo "这个包（${src}）用完就删掉；旧电脑上那一份等新电脑确认没问题后也删掉。"
