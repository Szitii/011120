#!/usr/bin/env bash
# Do the migrations that are not deployed yet run on a database that is in use? Production is where a migration
# would otherwise meet its first row. What production runs is the last version tag (deploy.sh sets it after a
# deploy), so everything since then is new to it: what this branch adds, and what is merged and waits.
# On a disposable server:
#   1. the database built from nothing with all migrations, and the contract check on it;
#   2. the database as that version has it, with the data the database tests leave behind;
#   3. the new migrations on top of that, the way backend/scripts/migrate.sh does it, looking at each step whether the
#      old server could go on there;
#   4. that version's server on the new structure: for a minute or two of every deploy that is what runs;
#   5. the two databases must have the same structure, functions and permissions.
#
#   DATABASE_URL=<a superuser on a disposable server> bash scripts/ci/upgrade-path.sh [branch that is deployed from, default origin/main]
# PG_DUMP: how to call a pg_dump that is not older than the server, if the one in PATH is.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DATABASE_URL:?Set DATABASE_URL to a superuser on a disposable PostgreSQL server.}"
[ "${COMPANION_SOCIAL_TEST_DATABASE:-}" = 1 ] || { echo "Refusing to run without COMPANION_SOCIAL_TEST_DATABASE=1." >&2; exit 2; }
. backend/scripts/ops-lib.sh
MIGRATION_FILES=backend/supabase/migrations
base="$(git merge-base "${1:-origin/main}" HEAD)"
deployed="$(git describe --tags --abbrev=0 --match 'v[0-9]*' "$base" 2>/dev/null || true)"
[ -n "$deployed" ] || { echo "找不到版本标签，不知道线上是哪一版。先运行 git fetch --tags；浅克隆再加 --unshallow（CI 里是 fetch-depth: 0）。" >&2; exit 1; }
base="$(git rev-parse "$deployed^{commit}")"

# A migration that was deployed has run, and is never run again: a change to it would reach new databases only.
changed="$(git diff --name-only --no-renames --diff-filter=ad "$base" HEAD -- "$MIGRATION_FILES")"
removed="$(git diff --name-only --no-renames --diff-filter=D "$base" HEAD -- "$MIGRATION_FILES")"
if [ -n "$changed$removed" ]; then
  echo "已经上线（$deployed）的迁移不能改、不能删，线上不会再执行一次。改成写一个新的迁移：" >&2
  printf '  %s\n' $changed $removed >&2
  exit 1
fi
added="$(git diff --name-only --no-renames --diff-filter=A "$base" HEAD -- "$MIGRATION_FILES")"
if [ -z "$added" ]; then echo "No new migrations."; exit 0; fi
echo "New migrations:"; printf '  %s\n' $added

work="$(mktemp -d)"
trap 'git worktree remove --force "$work/base" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
on() { printf '%s/%s' "${DATABASE_URL%/*}" "$1"; }   # the same server, another database
for name in upgrade_path from_nothing; do psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -c "create database $name"; done

# First: test-postgres.sh makes the roles, and roles belong to the whole server.
echo "== built from nothing, with the contract check"
DATABASE_URL="$(on from_nothing)" bash backend/scripts/test-postgres.sh > "$work/log" 2>&1 || { tail -60 "$work/log" >&2; exit 1; }

echo "== $deployed at $(git rev-parse --short "$base"), with data"
git worktree add -q --detach "$work/base" "$base"
(cd "$work/base" && npm ci --ignore-scripts --silent
  export DATABASE_URL="$(on upgrade_path)" COMPANION_SOCIAL_DEV_DATABASE=1
  npm run -s dev:mobile:db:init && bash scripts/ci/mobile-dev-gates.sh) > "$work/log" 2>&1 || { tail -60 "$work/log" >&2; exit 1; }

echo "== the new migrations on it"
# Each is there as soon as it ran, and the old server goes on in between, for good when the next one stops: after every
# one of them, no function may call one that only a later file brings (PL/pgSQL looks for it when it runs).
for file in $added; do
  basename "$file" .sql > "$work/one"
  (use_database "$(on upgrade_path)" && apply_migrations "$work/one")
  early="$(psql "$(on upgrade_path)" -X -At -v ON_ERROR_STOP=1 -c "
    select distinct n.nspname || '.' || p.proname || ' 用到还没有的 ' || m[1] || '.' || m[2]
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace, regexp_matches(p.prosrc, '\m(public|companion_private|companion_admin)\.([a-z0-9_]+)\s*\(', 'g') m
    where n.nspname in ('public', 'companion_private', 'companion_admin')
      and not exists(select 1 from pg_proc x where x.pronamespace::regnamespace::text = m[1] and x.proname = m[2])
      and not exists(select 1 from pg_class x where x.relnamespace::regnamespace::text = m[1] and x.relname = m[2])")"
  if [ -n "$early" ]; then printf '迁移 %s 执行完时：\n%s\n把这个函数挪到后面那个迁移里。\n' "$(cat "$work/one")" "$early" >&2; exit 1; fi
done

# This branch's questions to that version's server: the script works in the folder it is started in.
echo "== its server on the new structure"
questions="$PWD/scripts/ci/mobile-dev-smoke.sh"
(cd "$work/base" && DATABASE_URL="$(on upgrade_path)" COMPANION_SOCIAL_DEV_DATABASE=1 bash "$questions") > "$work/log" 2>&1 || { tail -60 "$work/log" >&2; exit 1; }

echo "== the same structure as from nothing?"
for name in upgrade_path from_nothing; do
  # Column order aside, two databases with the same structure give the same text (but for \restrict, a random word).
  ${PG_DUMP:-pg_dump} --schema-only --schema=public --schema=companion_private --schema=companion_admin "$(on "$name")" | grep -vE '^\\(un)?restrict ' > "$work/$name.sql"
done
if ! diff -u "$work/from_nothing.sql" "$work/upgrade_path.sql" > "$work/diff"; then
  echo "在有数据的库上执行完新迁移，结构和从零建的不一样（- 从零建，+ 升级来的）：" >&2
  head -80 "$work/diff" >&2
  exit 1
fi
echo "Upgrade path ok."
