#!/usr/bin/env bash
# Applies new files in supabase/migrations/ to the database in $SUPABASE_DB_URL.
# Run by .github/workflows/db-migrate.yml on every push to main that touches a
# migration. Each file runs once, in filename order, in its own transaction;
# applied names are recorded in ops.applied_migrations.
#
# Safety: a file containing DROP TABLE / DROP COLUMN / DROP SCHEMA / TRUNCATE /
# DELETE FROM is refused unless it has the line `-- allow-destructive` (only add
# that after the owner has read the file).
set -euo pipefail

: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is not set}"
# Tolerate a pasted secret with stray spaces, newlines or quotes.
SUPABASE_DB_URL="$(printf '%s' "$SUPABASE_DB_URL" | tr -d '
' | sed -e 's/^[[:space:]"'"'"']*//' -e 's/[[:space:]"'"'"']*$//')"
case "$SUPABASE_DB_URL" in
  postgres://*|postgresql://*) ;;
  *) echo "SUPABASE_DB_URL must start with postgresql:// (got ${#SUPABASE_DB_URL} chars starting '${SUPABASE_DB_URL:0:4}')" >&2; exit 1 ;;
esac
case "$SUPABASE_DB_URL" in
  *\[*|*\]*) echo "SUPABASE_DB_URL still has [ ] brackets around the password; remove them" >&2; exit 1 ;;
esac
DIR="${MIGRATIONS_DIR:-supabase/migrations}"
# Files applied by hand before this runner existed (recorded, never re-run).
BASELINE_FILE="${MIGRATIONS_BASELINE_FILE:-scripts/db-baseline.txt}"

psql_q() { psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -X -q -t -A "$@"; }

psql_q <<'SQL'
create schema if not exists ops;
revoke all on schema ops from public, anon, authenticated;
create table if not exists ops.applied_migrations (
  name text primary key,
  applied_at timestamptz not null default now()
);
SQL

# First run: record the hand-applied history instead of re-running it.
if [ "$(psql_q -c 'select count(*) from ops.applied_migrations')" = "0" ]; then
  echo "Baseline: recording hand-applied migrations from $BASELINE_FILE"
  while IFS= read -r name; do
    [ -z "$name" ] && continue
    psql_q -c "insert into ops.applied_migrations(name) values ('${name//\'/\'\'}') on conflict do nothing"
  done < "$BASELINE_FILE"
fi

applied="$(psql_q -c 'select name from ops.applied_migrations')"
ran=0
for f in "$DIR"/*.sql; do
  name="$(basename "$f")"
  grep -qxF "$name" <<<"$applied" && continue

  if grep -qiE '\b(drop[[:space:]]+(table|column|schema)|truncate|delete[[:space:]]+from)\b' "$f" \
     && ! grep -qx -- '-- allow-destructive' "$f"; then
    echo "REFUSED $name: destructive statement without '-- allow-destructive'" >&2
    exit 1
  fi

  echo "Applying $name"
  psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -X -q --single-transaction \
    -f "$f" \
    -c "insert into ops.applied_migrations(name) values ('${name//\'/\'\'}')"
  ran=$((ran + 1))
done

echo "Done: $ran migration(s) applied."
