#!/usr/bin/env bash
# Proves the access-control tests are not decorative: switch row-level
# security off on one table at a time and check that the test suite fails.
# Run against the LOCAL stack only (`npm run db:start` first).
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-supabase_db_requestdesk}"
TABLES=(organizations memberships requests request_contacts comments audit_log profiles documents assistant_runs)
sql() { docker exec "$DB_CONTAINER" psql -U postgres -qAt -c "$1"; }

echo "Baseline: all tests must pass with protection on."
npx vitest run >/dev/null 2>&1 || { echo "FAIL: baseline is red"; exit 1; }

missed=0
for table in "${TABLES[@]}"; do
  sql "alter table public.$table disable row level security"
  if npx vitest run >/dev/null 2>&1; then
    echo "MISSED  $table: tests still pass with protection off"
    missed=$((missed + 1))
  else
    echo "caught  $table"
  fi
  sql "alter table public.$table enable row level security"
done

npx vitest run >/dev/null 2>&1 || { echo "FAIL: suite is red after restoring protection"; exit 1; }
[ "$missed" -eq 0 ] && echo "All ${#TABLES[@]} tables are covered." || { echo "$missed table(s) not covered."; exit 1; }
