#!/usr/bin/env bash
# Proves a backup can be restored: restores it into a NEW scratch database on
# the server in ADMIN_DATABASE_URL, compares row counts with the source, then
# drops the scratch database. Never touches the source or any existing database.
#   ADMIN_DATABASE_URL=postgres://user:pass@host:5432/postgres \
#   SOURCE_DATABASE_URL=postgres://...            # optional, for count comparison
#   scripts/db-restore-check.sh backups/nextflow-20261225T101500Z.dump
set -euo pipefail

DUMP="${1:?Pass the .dump file to check}"
: "${ADMIN_DATABASE_URL:?Set ADMIN_DATABASE_URL to a server where a scratch database may be created}"
[ -f "$DUMP" ] || { echo "No such file: $DUMP"; exit 1; }
# The .sha256 file names the dump as it was written, so check from the dump's
# folder by file name. A mismatch (or unreadable file) stops the check.
if [ -f "$DUMP.sha256" ]; then
  expected="$(cut -d' ' -f1 "$DUMP.sha256")"
  actual="$(shasum -a 256 "$DUMP" | cut -d' ' -f1)"
  if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
    echo "Checksum MISMATCH for $DUMP: the backup changed or is damaged."
    exit 1
  fi
  echo "Checksum OK"
fi

SCRATCH="restore_check_$(date -u +%Y%m%d%H%M%S)"
strip() { printf '%s' "$1" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//'; }
ADMIN_URL="$(strip "$ADMIN_DATABASE_URL")"
# Same server and credentials, scratch database name.
SCRATCH_URL="$(printf '%s' "$ADMIN_URL" | sed -E "s#/[^/?]+(\?|$)#/$SCRATCH\1#")"

cleanup() { psql "$ADMIN_URL" -q -c "DROP DATABASE IF EXISTS \"$SCRATCH\"" >/dev/null 2>&1 || true; }
trap cleanup EXIT

psql "$ADMIN_URL" -q -c "CREATE DATABASE \"$SCRATCH\""
# Through psql with ON_ERROR_STOP so any error fails the check. A newer pg_dump
# (e.g. 18) emits "SET transaction_timeout", which older servers reject; that
# one line is dropped.
pg_restore --no-owner --no-privileges --file - "$DUMP" \
  | sed '/^SET transaction_timeout/d' \
  | psql -q -v ON_ERROR_STOP=1 "$SCRATCH_URL" >/dev/null
echo "Restored into scratch database $SCRATCH"

TABLES='"Workspace" "Member" "AuditLog" "Invoice" "InvoiceLine" "Document" "Lead" "WorkflowApp" "_prisma_migrations"'
count() { psql "$1" -At -c "SELECT count(*) FROM $2" 2>/dev/null || echo "-"; }
status=0
printf '%-22s %10s %10s\n' table restored source
for t in $TABLES; do
  restored="$(count "$SCRATCH_URL" "$t")"
  if [ -n "${SOURCE_DATABASE_URL:-}" ]; then source_count="$(count "$(strip "$SOURCE_DATABASE_URL")" "$t")"; else source_count="n/a"; fi
  flag=""
  if [ "$source_count" != "n/a" ] && [ "$restored" != "$source_count" ]; then flag="  <- differs (rows added since the backup?)"; fi
  [ "$restored" = "-" ] && { flag="  <- missing"; status=1; }
  printf '%-22s %10s %10s%s\n' "$t" "$restored" "$source_count" "$flag"
done
[ $status -eq 0 ] && echo "Restore check passed." || echo "Restore check FAILED."
exit $status
