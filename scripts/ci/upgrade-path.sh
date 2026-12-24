#!/usr/bin/env bash
# Do this branch's new migrations run on a database that is in use? Production is where a migration would
# otherwise meet its first row. On a disposable server:
#   1. the database built from nothing with all migrations, and the contract check on it;
#   2. the database as it is where this branch left main, with the data the database tests leave behind;
#   3. the branch's new migrations on top of that, the way backend/scripts/migrate.sh does it;
#   4. main's server on the new structure: for a minute or two of every deploy that is what runs;
#   5. the two databases must have the same structure, functions and permissions.
#
#   DATABASE_URL=<a superuser on a disposable server> bash scripts/ci/upgrade-path.sh [branch to compare with, default origin/main]
# PG_DUMP: how to call a pg_dump that is not older than the server, if the one in PATH is.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DATABASE_URL:?Set DATABASE_URL to a superuser on a disposable PostgreSQL server.}"
[ "${COMPANION_SOCIAL_TEST_DATABASE:-}" = 1 ] || { echo "Refusing to run without COMPANION_SOCIAL_TEST_DATABASE=1." >&2; exit 2; }
. backend/scripts/ops-lib.sh
MIGRATION_FILES=backend/supabase/migrations
base="$(git merge-base "${1:-origin/main}" HEAD)"

# A migration that is merged may have run already, and is never run again: a change to it would reach new
# databases only.
changed="$(git diff --name-only --no-renames --diff-filter=ad "$base" HEAD -- "$MIGRATION_FILES")"
removed="$(git diff --name-only --no-renames --diff-filter=D "$base" HEAD -- "$MIGRATION_FILES")"
if [ -n "$changed$removed" ]; then
  echo "已经合并进 main 的迁移不能改、不能删（线上执行过就不会再执行）。改成写一个新的迁移：" >&2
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

echo "== main at $(git rev-parse --short "$base"), with data"
git worktree add -q --detach "$work/base" "$base"
(cd "$work/base" && npm ci --ignore-scripts --silent
  export DATABASE_URL="$(on upgrade_path)" COMPANION_SOCIAL_DEV_DATABASE=1
  npm run -s dev:mobile:db:init && bash scripts/ci/mobile-dev-gates.sh) > "$work/log" 2>&1 || { tail -60 "$work/log" >&2; exit 1; }

echo "== the new migrations on it"
(use_database "$(on upgrade_path)" && apply_migrations)

if [ -f "$work/base/scripts/ci/mobile-dev-smoke.sh" ]; then
  echo "== main's server on the new structure"
  (cd "$work/base" && DATABASE_URL="$(on upgrade_path)" COMPANION_SOCIAL_DEV_DATABASE=1 bash scripts/ci/mobile-dev-smoke.sh) > "$work/log" 2>&1 || { tail -60 "$work/log" >&2; exit 1; }
fi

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
