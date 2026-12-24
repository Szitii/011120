#!/usr/bin/env bash
set -euo pipefail

for suite in protection community account agent chat reach push mood life home memory connection wallet heartbeat admin retention costs autopost companion dms dm-followups crisis limits app-errors legal purge mcp content; do
  node --experimental-strip-types "backend/db-tests/${suite}-runtime.ts"
done

bash scripts/ci/mobile-dev-smoke.sh
