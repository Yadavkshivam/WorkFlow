#!/usr/bin/env bash
# Logical backup of the database in DATABASE_URL (custom format, compressed).
#   DATABASE_URL=postgres://... scripts/db-backup.sh [output-dir]
# Read-only: pg_dump never changes the source database.
# Neon also keeps point-in-time history (see docs/OPERATIONS.md); this file is
# the off-platform copy you can restore anywhere.
set -euo pipefail

: "${DATABASE_URL:?Set DATABASE_URL to the database to back up}"
OUT_DIR="${1:-backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/nextflow-$STAMP.dump"

# Prisma-style ?sslmode=... and ?schema=... are fine for libpq except "schema".
URL="$(printf '%s' "$DATABASE_URL" | sed -E 's/([?&])schema=[^&]*&?/\1/; s/[?&]$//')"

pg_dump --format=custom --compress=6 --no-owner --no-privileges --file "$FILE" "$URL"
shasum -a 256 "$FILE" > "$FILE.sha256"
echo "Backup written: $FILE ($(du -h "$FILE" | cut -f1))"
