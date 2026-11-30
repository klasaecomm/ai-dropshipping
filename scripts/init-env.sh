#!/usr/bin/env bash
# Creates .env from .env.example with freshly generated secrets.
# Values already exported in the environment win (e.g. ANTHROPIC_API_KEY=sk-... scripts/init-env.sh).
# Usage: scripts/init-env.sh [target-file]   (default: .env in the repository root)
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
target="${1:-$root/.env}"
example="$root/.env.example"

if [ -e "$target" ]; then
  echo "$target already exists; remove it first to generate a new one." >&2
  exit 1
fi

random_hex() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$1"
  else
    node -e "process.stdout.write(require('crypto').randomBytes($1).toString('hex'))"
  fi
}

random_base64_32() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -base64 32
  else
    node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"
  fi
}

APP_PASSWORD="${APP_PASSWORD:-$(random_hex 9)}"
APP_SESSION_SECRET="${APP_SESSION_SECRET:-$(random_hex 32)}"
POSTGRES_PASSWORD="${POSTGRES_PASSWORD:-$(random_hex 16)}"
RUNTIME_API_KEY="${RUNTIME_API_KEY:-$(random_hex 32)}"
STORE_BUILDER_SERVICE_KEY="${STORE_BUILDER_SERVICE_KEY:-$(random_hex 32)}"
ANTHROPIC_API_KEY="${ANTHROPIC_API_KEY:-}"
OPENAI_API_KEY="${OPENAI_API_KEY:-}"
# Used only with services/docker-compose.integrations.yml.
BFF_AUTH_TOKEN="${BFF_AUTH_TOKEN:-$(random_hex 32)}"
META_CREATIVE_SOURCE_KEY="${META_CREATIVE_SOURCE_KEY:-$(random_hex 32)}"
META_ADS_EXCHANGE_SERVICE_TOKEN="${META_ADS_EXCHANGE_SERVICE_TOKEN:-$(random_hex 32)}"
ALIEXPRESS_EXCHANGE_SERVICE_TOKEN="${ALIEXPRESS_EXCHANGE_SERVICE_TOKEN:-$(random_hex 32)}"
META_TOKEN_ENCRYPTION_KEY="${META_TOKEN_ENCRYPTION_KEY:-$(random_base64_32)}"
META_STORAGE_SECRET_KEY="${META_STORAGE_SECRET_KEY:-$(random_hex 16)}"
RABBITMQ_PASSWORD="${RABBITMQ_PASSWORD:-$(random_hex 16)}"
generated="APP_PASSWORD APP_SESSION_SECRET POSTGRES_PASSWORD RUNTIME_API_KEY STORE_BUILDER_SERVICE_KEY ANTHROPIC_API_KEY OPENAI_API_KEY BFF_AUTH_TOKEN META_CREATIVE_SOURCE_KEY META_ADS_EXCHANGE_SERVICE_TOKEN ALIEXPRESS_EXCHANGE_SERVICE_TOKEN META_TOKEN_ENCRYPTION_KEY META_STORAGE_SECRET_KEY RABBITMQ_PASSWORD"
# shellcheck disable=SC2163
export $generated

umask 077
awk -v generated="$generated" '
  BEGIN { split(generated, names, " "); for (i in names) fill[names[i]] = 1 }
  {
    eq = index($0, "=")
    if ($0 !~ /^#/ && eq > 0) {
      name = substr($0, 1, eq - 1)
      if ((name in fill) && substr($0, eq + 1) == "") { print name "=" ENVIRON[name]; next }
    }
    print
  }
' "$example" > "$target"

echo "Created $target"
echo "Panel login password: $APP_PASSWORD"
if [ -z "$ANTHROPIC_API_KEY" ]; then
  echo "ANTHROPIC_API_KEY is empty: the panel and the demo data work, AI stages fail until you set it in $target."
fi
