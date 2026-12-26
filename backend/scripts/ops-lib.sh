# shellcheck shell=bash
# 备份、恢复、迁移、部署几个脚本共用的函数。用 source 读进来；读进来本身什么都不做。
# 定时备份用的是 macOS 自带的 bash 3.2，这里只写它认得的语法。

OPS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MIGRATIONS="$OPS_DIR/../supabase/migrations"
# 从这个编号起，每个迁移会把自己记进 companion_private.schema_migrations；更早的没有记录。
FIRST_RECORDED=202611270069
OUR_SCHEMAS="'public', 'companion_private', 'companion_admin'"

# ───────────────────────── 连接 ─────────────────────────

percent_decode() {   # 连接串里 %40 这样的写法
  case "$1" in *%*) ;; *) printf '%s' "$1"; return 0 ;; esac
  if printf '%s' "$1" | grep -qE '%($|.$|[^0-9A-Fa-f]|.[^0-9A-Fa-f])'; then echo "连接串里有写坏的 % 编码。" >&2; return 1; fi
  printf '%b' "$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/%/\\x/g')"
}

# 把连接串拆进 PGHOST、PGUSER、PGPASSWORD 这些环境变量：之后的 psql、pg_dump 不用在命令里带连接串，
# 密码就不会出现在进程列表里（ps 看得到命令的参数）。拆法和 PostgreSQL 自己的一样；没写的项不动。
use_database() {   # $1 = postgresql://用户:密码@主机:端口/库?参数
  local rest="$1" login="" host="" port="" name="" params="" pair value
  case "$rest" in
    postgres://*|postgresql://*) rest="${rest#*://}" ;;
    *) echo "连接串要以 postgresql:// 开头。" >&2; return 1 ;;
  esac
  case "${rest%%/*}" in *@*) login="${rest%%@*}"; rest="${rest#*@}" ;; esac
  case "$rest" in *\?*) params="${rest#*\?}"; rest="${rest%%\?*}" ;; esac
  case "$rest" in */*) name="${rest#*/}"; rest="${rest%%/*}" ;; esac
  case "$rest" in
    *,*) echo "连接串里只能写一台主机。" >&2; return 1 ;;
    \[*\]*) host="${rest#\[}"; host="${host%%\]*}"; port="${rest##*\]}"; port="${port#:}" ;;
    *:*) host="${rest%%:*}"; port="${rest#*:}" ;;
    *) host="$rest" ;;
  esac
  if [ -n "$host" ]; then PGHOST="$(percent_decode "$host")" || return 1; export PGHOST; fi
  if [ -n "$port" ]; then export PGPORT="$port"; fi
  if [ -n "$name" ]; then PGDATABASE="$(percent_decode "$name")" || return 1; export PGDATABASE; fi
  if [ -n "${login%%:*}" ]; then PGUSER="$(percent_decode "${login%%:*}")" || return 1; export PGUSER; fi
  case "$login" in *:*) PGPASSWORD="$(percent_decode "${login#*:}")" || return 1; export PGPASSWORD ;; esac
  while [ -n "$params" ]; do
    pair="${params%%&*}"
    case "$params" in *\&*) params="${params#*&}" ;; *) params="" ;; esac
    value="$(percent_decode "${pair#*=}")" || return 1
    case "${pair%%=*}" in
      sslmode) export PGSSLMODE="$value" ;;
      sslrootcert) export PGSSLROOTCERT="$value" ;;
      connect_timeout) export PGCONNECT_TIMEOUT="$value" ;;
      application_name) export PGAPPNAME="$value" ;;
      options) export PGOPTIONS="$value" ;;
      *) echo "连接串里有不认识的参数：${pair%%=*}" >&2; return 1 ;;
    esac
  done
}

# 连接串指向哪个数据库，不含密码。Supabase 的项目编号在用户名里（连接池）或主机名里（直连），两种写法认成同一个。
database_id() (
  unset PGHOST PGUSER PGDATABASE PGPORT
  use_database "$1" || exit 1
  case "${PGUSER:-} ${PGHOST:-}" in
    *.*' '*.pooler.supabase.com) echo "supabase ${PGUSER#*.}" ;;
    *' 'db.*.supabase.co) host="${PGHOST#db.}"; echo "supabase ${host%.supabase.co}" ;;
    *) echo "${PGHOST:-} ${PGPORT:-5432} ${PGDATABASE:-}" ;;
  esac
)

ask() { psql -X -At -v ON_ERROR_STOP=1 -c "$1"; }

# ───────────────────────── 部署到哪里 ─────────────────────────

# 设好 APP、CONFIG、ADMIN_DB。不写 DEPLOY_TO 就是线上；DEPLOY_TO=staging 是试用环境，它的连接串用另一个名字
# STAGING_DB，并且和仓库里写着的线上项目（frontend/.env.example）对一遍：试用的迁移绝不能跑到线上的库里。
deploy_target() {
  local root="$OPS_DIR/../.." live
  DEPLOY_TO="${DEPLOY_TO:-production}"
  case "$DEPLOY_TO" in
    production)
      : "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
      APP=companion-social-api
      CONFIG=fly.toml ;;
    staging)
      : "${STAGING_DB:?先设置 STAGING_DB（试用环境的管理员连接串）}"
      if [ -n "${ADMIN_DB:-}" ]; then echo "部署到试用环境时不要同时设置 ADMIN_DB（那是线上的）。" >&2; return 1; fi
      live="$(sed -n 's#^EXPO_PUBLIC_SUPABASE_URL=https://\([a-z0-9]*\)\.supabase\.co.*#\1#p' "$root/frontend/.env.example")"
      if [ -z "$live" ]; then echo "frontend/.env.example 里读不到线上的 Supabase 项目，没法确认 STAGING_DB 不是线上。" >&2; return 1; fi
      case "$(database_id "$STAGING_DB")" in
        "supabase $live") echo "STAGING_DB 就是线上的数据库，停下。" >&2; return 1 ;;
        'supabase '?*) ;;
        *) echo "看不出 STAGING_DB 是哪个 Supabase 项目，没法确认它不是线上。用 Supabase 后台给的 Session pooler 连接串。" >&2; return 1 ;;
      esac
      ADMIN_DB="$STAGING_DB"
      CONFIG=fly.staging.toml
      APP="$(sed -n 's/^app = "\(.*\)"$/\1/p' "$root/$CONFIG")" ;;
    *) echo "DEPLOY_TO 只能是 production（不写就是它）或 staging。" >&2; return 1 ;;
  esac
}

# ───────────────────────── 迁移 ─────────────────────────

# 问不出来（断线）时整个脚本停下，不能当成“没有”：没有记录表意味着从第一个迁移开始执行。
has_migration_table() {
  local answer
  answer="$(ask "select to_regclass('companion_private.schema_migrations') is not null")" || exit 1
  [ "$answer" = t ]
}
# public 里一张表都没有：还没建过任何东西。
is_empty_database() { [ "$(ask "select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')")" = 0 ]; }

# 按文件名顺序补执行还没记录的迁移。空库从第一个开始；已经有记录表的库，0069 之前的线上都执行过，跳过。
# 有记录的每个文件整个作为一条消息发出去（-c，不是 -f）：-f 每条语句在网络上来回一趟，这期间锁着的表谁都用不了。
# lock_timeout：等别人（比如正在跑的备份）放开一张表最多等 3 秒，等的时候所有要用这张表的请求都排在后面。
# 它要写在同一条消息里：每次 psql 都是一个新连接。
# $1（可选）：一个文件，一行一个迁移名。给了它，有记录的那些迁移只执行名单里的（恢复备份时用：先回到备份那天的结构）。
apply_migrations() {
  local only="${1:-}" applied="" from_zero=1 ran=0 file name
  if has_migration_table; then
    from_zero=0
    applied="$(ask "select name from companion_private.schema_migrations")" || return 1
  fi
  for file in "$MIGRATIONS"/*.sql; do
    name="$(basename "$file" .sql)"
    if [[ "${name%%_*}" < "$FIRST_RECORDED" ]]; then
      if [ "$from_zero" = 0 ]; then continue; fi
      psql -X -q -v ON_ERROR_STOP=1 -f "$file" || { echo "迁移 $name 出错，停下。" >&2; return 1; }
      ran=$((ran + 1))
      continue
    fi
    if [ -n "$only" ] && ! grep -qxF "$name" "$only"; then continue; fi
    if grep -qxF "$name" <<<"$applied"; then continue; fi
    if ! grep -qF "values ('$name')" "$file"; then
      echo "迁移 $name 没有把自己写进 schema_migrations（文件末尾要有 insert into companion_private.schema_migrations(name) values ('$name');），没有执行。" >&2
      return 1
    fi
    echo "执行迁移：$name"
    if ! psql -X -q -v ON_ERROR_STOP=1 -c "set lock_timeout = '3s'; $(cat "$file")"; then
      echo "迁移 $name 整个没有生效，停下。上面写着 lock timeout 或 deadlock 时，是有别的东西正在用数据库（比如每天的备份）：过几分钟再运行一次同一条命令，会从这一个接着做。" >&2
      return 1
    fi
    if [ "$(ask "select exists(select 1 from companion_private.schema_migrations where name = '$name')")" != "t" ]; then
      echo "迁移 $name 执行后没有记录，停下检查。" >&2
      return 1
    fi
    ran=$((ran + 1))
  done
  if [ "$ran" -eq 0 ]; then echo "没有新的迁移。"; else echo "执行了 $ran 个迁移。"; fi
}

# ───────────────────────── 备份文件的加密 ─────────────────────────

# 钥匙是一个只有一行随机字符的文件。没有它，加密过的备份谁也打不开。
backup_key_file() { printf '%s' "${BACKUP_KEY_FILE:-$HOME/.011120-backup-key}"; }
has_backup_key() { [ -f "$(backup_key_file)" ] && [ "$(head -1 "$(backup_key_file)" | tr -d '\n' | wc -c | tr -d ' ')" -ge 32 ]; }
make_backup_key() {   # 已经有就不动
  local file
  file="$(backup_key_file)"
  [ ! -e "$file" ] || return 1
  (umask 077 && /usr/bin/openssl rand -hex 32 > "$file.part" && mv "$file.part" "$file") && has_backup_key
}

# 这台电脑上钥匙的情况，setup-mac.sh 照着办：have 有；lost 没有，可是已经有加密的备份（要找回来，不能新建）；
# wait 连数据库的连接串都还没有（先从旧电脑带东西过来，里面可能就有钥匙）；none 从来没有过，可以生成。
backup_key_state() {   # $1 = 备份目录
  if has_backup_key; then echo have
  elif ls "$1"/data-*.dump.enc >/dev/null 2>&1; then echo lost
  elif [ ! -f "$HOME/.011120-password" ]; then echo wait
  else echo none
  fi
}

# 这个备份是不是 48 小时以内的。文件名里就是时间（UTC），所以按名字比，不看文件的日期（换电脑、复制会变）。
backup_is_recent() {   # $1 = 备份文件
  local since
  since="$(date -u -v-48H +%Y%m%dT%H%M%SZ 2>/dev/null || date -u -d '48 hours ago' +%Y%m%dT%H%M%SZ)" || return 1
  [[ "$(basename "$1")" > "data-$since" ]]
}

# 和 pack.sh 同一种加密。手工解开：openssl enc -d -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 -pass file:<钥匙文件> -in <备份>
backup_crypt() { /usr/bin/openssl enc -aes-256-cbc -md sha256 -pbkdf2 -iter 600000 "$@" -pass "file:$(backup_key_file)"; }

# 把一个备份的内容写到标准输出；.enc 的先解密，加密以前的 .dump 照样能读。明文不落盘。
open_backup() {   # $1 = 备份文件
  case "$1" in
    *.enc|*.enc.part)
      if ! has_backup_key; then echo "这个备份是加密的，但没有钥匙 $(backup_key_file)。把另存的那一份放回来再试。" >&2; return 1; fi
      backup_crypt -d -in "$1" ;;
    *) cat "$1" ;;
  esac
}

# 对一个备份运行 pg_restore。它读够了就停，剩下的由 cat 读完：不然前面的解密会因为没人接而报错，而且
# 读到末尾才知道整个文件是好的。
from_backup() {   # $1 = 备份文件，后面是 pg_restore 的参数
  local file="$1"
  shift
  open_backup "$file" | { status=0; pg_restore "$@" || status=$?; cat > /dev/null; exit "$status"; }
}

# 从 pg_restore 写出来的 SQL 里，数每张表有几行数据：“模式.表<Tab>行数”。
count_rows() {
  awk '/^COPY .* FROM stdin;$/ { table = $2; rows = 0; while ((getline line) > 0 && line != "\\.") rows++; print table "\t" rows }'
}

# ───────────────────────── 其他 ─────────────────────────

# 弹一条 macOS 通知；别的系统上什么都不做。
notify() {   # $1 = 标题，$2 = 内容
  command -v osascript >/dev/null 2>&1 || return 0
  osascript - "$1" "$2" >/dev/null 2>&1 <<'EOS' || true
on run argv
  display notification (item 2 of argv) with title (item 1 of argv)
end run
EOS
}

# 找到 PostgreSQL 17 的命令并放进 PATH：要用到 initdb 的脚本（在本机起一个临时的库）用。
use_postgres_17() {
  local dir
  for dir in "$(dirname "$(command -v initdb 2>/dev/null || echo /none/initdb)")" /Applications/Postgres.app/Contents/Versions/17/bin /usr/lib/postgresql/17/bin; do
    case "$("$dir/initdb" --version 2>/dev/null || true)" in *' 17.'*) export PATH="$dir:$PATH"; return 0 ;; esac
  done
  echo "没找到 PostgreSQL 17（initdb）。Mac 上运行 scripts/maintainer/setup-mac.sh 会装上。" >&2
  return 1
}
