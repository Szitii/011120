#!/usr/bin/env bash
# 设定谁是数据的最高控制人：已删除的家机、已注销的账号留下的内容，只有 TA 和 TA 在后台授权的人能看、能删。
# 后台里谁也改不了这一项，只有拿着数据库管理员连接串的人能改，所以是一个脚本。
#
#   ADMIN_DB=<管理员连接串> bash backend/scripts/data-controller.sh            看现在是谁，有哪些主管可以选
#   ADMIN_DB=<管理员连接串> bash backend/scripts/data-controller.sh <账号名>…  设成这一个或这几个主管（会先问一次）
#
# <账号名> 是 TA 登录后台用的数据库账号，后台的操作日志里“操作人”写的就是它。可以有几个，权力一样大。
# 写在命令后面的就是全部：没写到的收回，所以要加一个人，得把原来的也写上。
# 收回以后，TA 以前授权的人不变（留下的最高控制人可以在后台收回）。
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/ops-lib.sh"
: "${ADMIN_DB:?先设置 ADMIN_DB（管理员连接串）}"
use_database "$ADMIN_DB"

[ "$(ask "select to_regclass('companion_private.data_access') is not null")" = t ] || { echo "线上还没有这个功能：先部署带迁移 0144 的版本。" >&2; exit 1; }
# 后台的主管账号；数据库管理员自己，和拥有管理员权限的账号不算。
ADMIN="(select relowner from pg_class where oid = 'companion_private.data_access'::regclass)"
PEOPLE="from pg_roles r where not r.rolsuper and r.rolname <> 'companion_controller' and not pg_has_role(r.oid, $ADMIN, 'MEMBER')"
STAFF="$PEOPLE and r.rolcanlogin and pg_has_role(r.oid, 'companion_admin', 'MEMBER')"
# 停用了登录的也算：不收回的话，重新启用以后 TA 又是最高控制人。
CHIEF="pg_has_role(r.oid, 'companion_controller', 'MEMBER')"
now="$(ask "select string_agg(r.rolname, ' ' order by r.rolname) $PEOPLE and $CHIEF")"
echo "现在的最高控制人：${now:-还没有设定，所以谁也看不到、删不了}"

if [ $# = 0 ]; then
  echo "可以选的主管："
  ask "select '  ' || r.rolname $STAFF order by r.rolname"
  echo "要设定就把账号名写在命令后面，可以写几个，用空格隔开。没写到的会收回。"
  exit 0
fi
# 名字交给 psql 去加引号，不拼进语句里。
for login in "$@"; do
  [ "$(psql -X -At -v ON_ERROR_STOP=1 -v login="$login" <<<"select count(*) $STAFF and r.rolname = :'login'")" = 1 ] || { echo "没有叫 $login 的主管。不写账号名运行一次，看有哪些。" >&2; exit 1; }
done
names="$(printf '%s\n' "$@")"
LISTED="r.rolname = any(string_to_array(:'names', E'\\n'))"
listed() { psql -X -At -v ON_ERROR_STOP=1 -v names="$names" <<<"select string_agg(r.rolname, ' ' order by r.rolname) $1"; }
wanted="$(listed "$PEOPLE and $LISTED")"
[ "$now" != "$wanted" ] || { echo "$wanted 已经是了，没有动。"; exit 0; }
gone="$(listed "$PEOPLE and $CHIEF and not $LISTED")"

echo "要设成：$wanted"
[ -z "$gone" ] || echo "要收回：$gone"
printf '确定就输入 yes：'
read -r sure || sure=""
[ "$sure" = yes ] || { echo "没有动。"; exit 1; }

# 一起成功或一起不动。每个有变化的人都记进后台的操作日志。
psql -X -q -v ON_ERROR_STOP=1 -v names="$names" <<SQL
begin;
select companion_private.admin_note('DATA_CONTROLLER', 'DATA_ACCESS', r.rolname::text, null, '用 data-controller.sh ' || case when $LISTED then '设定' else '收回' end)
  $PEOPLE and ($LISTED) <> $CHIEF \g /dev/null
select format('revoke companion_controller from %I', r.rolname) $PEOPLE and $CHIEF and not $LISTED \gexec
select format('grant companion_controller to %I', r.rolname) $PEOPLE and not $CHIEF and $LISTED \gexec
delete from companion_private.data_access d using pg_roles r where d.login = r.rolname and $LISTED;
commit;
SQL
[ "$(ask "select string_agg(r.rolname, ' ' order by r.rolname) $PEOPLE and $CHIEF")" = "$wanted" ] || { echo "设定以后核对不上，请把上面的输出交给开发。" >&2; exit 1; }
echo "好了：$wanted 是最高控制人。TA 打开后台，“处理”那一组里会多出“数据处理”。"
