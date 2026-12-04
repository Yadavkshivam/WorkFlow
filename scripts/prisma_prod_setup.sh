#!/usr/bin/env bash
set -euo pipefail

# Minimal script to prepare Prisma in production (post-deploy hook or CI).
# It runs client generation and applies pending migrations.

npx prisma generate
# Apply committed migrations. A database created earlier with `db push` must be
# baselined once first: npx prisma migrate resolve --applied 0_init
npx prisma migrate deploy
