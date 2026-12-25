#!/usr/bin/env bash
set -euo pipefail

# What the API answers in all these suites is kept and held against contracts/openapi at the end.
kept="$(mktemp -d)"
trap 'rm -rf "$kept"' EXIT
export ANSWERS="$kept/answers.jsonl"
npm run -s bundle:openapi -- -o "$kept/openapi.json"

for suite in isolation protection community account agent chat reach push mood life home memory connection wallet heartbeat admin retention costs autopost companion dms dm-followups crisis limits app-errors legal purge mcp content billing contract; do
  node --experimental-strip-types --import ./backend/scripts/record-answers.ts "backend/db-tests/${suite}-runtime.ts"
done
node --experimental-strip-types backend/scripts/check-answers.ts "$kept/openapi.json" "$ANSWERS"

bash scripts/ci/mobile-dev-smoke.sh
