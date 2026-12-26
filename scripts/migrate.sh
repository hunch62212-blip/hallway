#!/bin/bash
# Runs one file from supabase/migrations on the live database. Each file is one transaction: it all applies or none does.
# Usage: scripts/migrate.sh supabase/migrations/FILE.sql [--dry-run]   (--dry-run runs it and then undoes it)
set -euo pipefail
cd "$(dirname "$0")/.."
FILE=$1
set -a; . ~/.claude/secrets/supabase.env; set +a
REF=$(printf %s "$NEXT_PUBLIC_SUPABASE_URL" | sed 's#https://##;s#\..*##')
SQL=$(cat "$FILE")
if [ "${2:-}" = --dry-run ]; then
  [ "$(grep -c '^commit;$' "$FILE")" = 1 ] || { echo "Expected exactly one commit line."; exit 1; }
  SQL=$(sed 's/^commit;$/rollback;/' "$FILE")
fi
OUT=$(jq -n --arg q "$SQL" '{query:$q}' | curl -s -w '\n%{http_code}' -X POST "https://api.supabase.com/v1/projects/$REF/database/query" \
  -H "Authorization: Bearer $SUPABASE_ACCESS_TOKEN" -H 'content-type: application/json' -d @-)
echo "$OUT"
[[ "$(tail -1 <<<"$OUT")" = 20* ]]
