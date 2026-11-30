#!/usr/bin/env bash
# Runs the panel without Docker: bun (install, build) + Node 22 + your own PostgreSQL.
# Reads .env from the repository root when present; DATABASE_URL must point at an existing database.
# The schema is created and migrated by the panel itself on start (backend/schema.sql).
# Usage: scripts/start-local.sh [--no-build]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

: "${DATABASE_URL:?Set DATABASE_URL, e.g. postgres://postgres:postgres@127.0.0.1:5432/dropshipping_ai}"
: "${APP_PASSWORD:?Set APP_PASSWORD (scripts/init-env.sh generates one)}"
: "${APP_SESSION_SECRET:?Set APP_SESSION_SECRET (scripts/init-env.sh generates one)}"

export PORT="${PORT:-8080}"
export APP_ORIGIN="${APP_ORIGIN:-http://localhost:$PORT}"
export DATA_DIR="${DATA_DIR:-$root/data}"
export ASSET_DIR="${ASSET_DIR:-$DATA_DIR/assets}"
# Agent runtime started separately (cd runtime && npm ci && npm start); the same key on both sides.
if [ -z "${SRODOWISKO_URL:-}" ] && [ -n "${RUNTIME_API_KEY:-}" ]; then
  export SRODOWISKO_URL="http://127.0.0.1:8090" SRODOWISKO_KONTRAKT=v1 SRODOWISKO_API_KEY="$RUNTIME_API_KEY"
fi
mkdir -p "$ASSET_DIR"

if [ "${1:-}" != "--no-build" ]; then
  bun install --frozen-lockfile
  bun run build
fi

exec node dist/server/server.js
