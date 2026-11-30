#!/usr/bin/env bash
# Runs the agent runtime without Docker, next to a panel started with scripts/start-local.sh.
# Reads the same .env: RUNTIME_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, RUNTIME_GPT_FALLBACK, RUNTIME_MODEL_MAP.
# Agents started by the runtime execute commands as the current user (runtime/README.md, "Security").
# Usage: scripts/start-runtime.sh
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root"

if [ -f .env ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

: "${RUNTIME_API_KEY:?Set RUNTIME_API_KEY (scripts/init-env.sh generates one)}"
# The panel's own PORT must not leak into the runtime; it listens on 8090 unless RUNTIME_PORT says otherwise.
export PORT="${RUNTIME_PORT:-8090}"
export RUNTIME_DATA_DIR="${RUNTIME_DATA_DIR:-${DATA_DIR:-$root/data}/runtime}"

cd runtime
[ -d node_modules ] || npm ci
exec node src/server.mjs
