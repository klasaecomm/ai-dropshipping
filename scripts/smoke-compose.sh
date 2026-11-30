#!/usr/bin/env bash
# Checks a running `docker compose` stack end to end: health, readiness, password login, demo seed and its removal.
# Run from the repository root after `docker compose up -d --build`. Needs curl and jq.
set -euo pipefail

base="${PANEL_URL:-http://127.0.0.1:${PANEL_PORT:-8080}}"
password="$(grep '^APP_PASSWORD=' .env | cut -d= -f2-)"
demo_product="de300000-0000-4000-8000-000000000010"
step() { echo "--- $*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }

step "waiting for the panel at $base"
for _ in $(seq 1 90); do
  if curl -fsS "$base/readyz" >/dev/null 2>&1; then break; fi
  sleep 2
done
curl -fsS "$base/healthz" | jq -e '.ok == true' >/dev/null || fail "/healthz"
curl -fsS "$base/readyz" | jq -e '.ok == true' >/dev/null || fail "/readyz"
echo "healthz and readyz ok"

step "agent runtime is reachable from the panel"
docker compose exec -T panel node -e "fetch('http://127.0.0.1:8090/healthz').then(async r=>{console.log(r.status,await r.text());process.exit(r.ok?0:1)},e=>{console.error(e.message);process.exit(1)})" \
  || fail "runtime /healthz from the panel container"

step "API refuses requests without a session"
code="$(curl -s -o /dev/null -w '%{http_code}' "$base/api/products")"
[ "$code" = "401" ] || fail "expected 401 without login, got $code"

step "login with a wrong password is rejected"
code="$(curl -s -o /dev/null -w '%{http_code}' -H 'content-type: application/json' --data '{"password":"wrong-password"}' "$base/api/login")"
[ "$code" = "401" ] || fail "expected 401 for a wrong password, got $code"

step "login with APP_PASSWORD"
headers="$(curl -fsS -D - -o /dev/null -H 'content-type: application/json' --data "$(jq -cn --arg p "$password" '{password:$p}')" "$base/api/login")"
cookie="$(printf '%s\n' "$headers" | tr -d '\r' | grep -i '^set-cookie:' | head -1 | sed -E 's/^[^:]+: *([^;]+).*/\1/')"
[ -n "$cookie" ] || fail "no session cookie"
api() { curl -fsS -H "Cookie: $cookie" "$base$1"; }
api /api/me | jq -e '.authenticated == true' >/dev/null || fail "/api/me after login"
api /api/products | jq -e '.products | length == 0' >/dev/null || fail "fresh panel should have no products"
echo "login ok, panel empty"

step "demo seed"
docker compose exec -T panel node demo/seed.mjs
docker compose exec -T panel node demo/seed.mjs
api /api/products | jq -e --arg id "$demo_product" '[.products[].id] == [$id]' >/dev/null || fail "demo product missing from the list"
detail="$(api "/api/products/$demo_product")"
for stage in ads store supplier research brand; do
  printf '%s' "$detail" | jq -e --arg s "$stage" '.stages[] | select(.key == $s) | .status == "completed"' >/dev/null || fail "stage $stage not completed"
done
printf '%s' "$detail" | jq -e '[.stages[] | select(.key == "research") | .outdated] | all(. == null)' >/dev/null || fail "research marked outdated"
image="$(printf '%s' "$detail" | jq -r '.product.image_url')"
code="$(curl -s -o /dev/null -w '%{http_code}' -H "Cookie: $cookie" "$base$image?w=160")"
[ "$code" = "200" ] || fail "product thumbnail returned $code"
echo "demo product with 5 finished stages"

step "demo reset"
docker compose exec -T panel node demo/seed.mjs --reset
api /api/products | jq -e '.products | length == 0' >/dev/null || fail "demo product still listed after reset"

echo "smoke test passed"
