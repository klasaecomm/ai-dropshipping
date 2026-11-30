#!/usr/bin/env bash
# Adds or removes the demo product for a panel started with scripts/start-local.sh (same .env and data directory).
# With docker compose use: docker compose exec panel node demo/seed.mjs [--reset]
# Usage: scripts/demo.sh [seed|reset]
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"
if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi
: "${DATABASE_URL:?Set DATABASE_URL (the same database the panel uses)}"
export DATA_DIR="${DATA_DIR:-$root/data}"
export ASSET_DIR="${ASSET_DIR:-$DATA_DIR/assets}"

case "${1:-seed}" in
  seed) exec node demo/seed.mjs ;;
  reset) exec node demo/seed.mjs --reset ;;
  *) echo "usage: scripts/demo.sh [seed|reset]" >&2; exit 2 ;;
esac
