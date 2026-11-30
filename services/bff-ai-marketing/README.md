# bff-ai-marketing

BFF dla frontendu AI marketing. Serwis agreguje dane i akcje z `meta-ads-exchange`, a token Keycloak z frontendu przekazuje dalej do mikroserwisu domenowego.

## Local run

```bash
./gradlew test
./gradlew bootRun
```

Domyślnie aplikacja działa na `http://localhost:8082`.

## Implementation status

```text
DONE     JWT-protected BFF facade for meta-ads-exchange
DONE     Command Center aggregate endpoint for frontend screens
DONE     launch readiness endpoint for frontend wizard guardrails
DONE     Business Center-style discovery endpoint for selecting Meta business, ad account, page, pixel and catalog before account save
DONE     pass-through endpoints for accounts, campaigns, adsets, ads, targeting, assets, creatives, launch and automation
DONE     pass-through endpoints for full launch async/retry/validate, Instant Experience, CAPI/offline conversions, audiences, webhooks and DPA catalogs
DONE     full launch status polling endpoint and deterministic idempotencyKey fallback for frontend async submits
DONE     controller contract tests for Meta docs-level flows
NOT HERE Meta SDK, encrypted token storage, Liquibase tables and business automation logic; these stay in meta-ads-exchange
```

## Configuration

| Env | Default | Description |
| --- | --- | --- |
| `SERVER_PORT` | `8082` | Port BFF |
| `META_ADS_EXCHANGE_BASE_URL` | `http://localhost:8080` | URL mikroserwisu Meta Ads |
| `KEYCLOAK_ISSUER_URI` | `http://localhost:8081/realms/meta-ads` | Issuer JWT Keycloak |

Pełna lista zmiennych (AliExpress, Stripe, walidacja adresów, token serwisowy) jest w `../README.md`.

## API

Meta accounts:

- `GET /bff/meta/accounts`
- `POST /bff/meta/discovery/workspace`
- `POST /bff/meta/accounts`
- `GET /bff/meta/accounts/{accountId}`
- `POST /bff/meta/accounts/{accountId}/health-check`
- `GET /bff/meta/accounts/{accountId}/launch/readiness`
- `DELETE /bff/meta/accounts/{accountId}`

`POST /bff/meta/discovery/workspace` accepts a pasted Meta user/system-user access token, calls
Meta discovery edges through `meta-ads-exchange`, and returns selectable `businesses`,
`adAccounts`, `pages`, `pixels`, `catalogs` and `partialErrors`. The token is forwarded only for
this request and is not returned in the response. The final save still happens through
`POST /bff/meta/accounts`, where `meta-ads-exchange` encrypts the token.

Command Center dla frontendu:

- `GET /bff/meta/accounts/{accountId}/command-center?dateFrom=&dateTo=&campaignPage=0&campaignSize=20&campaignSearch=&campaignStatus=&campaignEffectiveStatus=&adsetPage=0&adsetSize=20&adsetSearch=&adsetCampaignId=&adsetStatus=&adsetEffectiveStatus=`
- `GET /bff/meta/accounts/{accountId}/command-center/overview?dateFrom=&dateTo=`
- `GET /bff/meta/accounts/{accountId}/command-center/campaigns?page=0&size=20&search=&status=&effectiveStatus=`
- `GET /bff/meta/accounts/{accountId}/command-center/adsets?page=0&size=20&search=&campaignId=&status=&effectiveStatus=`
- `GET /bff/meta/accounts/{accountId}/command-center/quality?dateFrom=&dateTo=`
- `GET /bff/meta/accounts/{accountId}/command-center/cohorts`

`command-center.overview` exposes Meta read-model sync timestamps:
`lastMetaDataPulledAt`, `lastCampaignsPulledAt`, `lastAdSetsPulledAt`, `lastAdsPulledAt`,
`lastInsightsPulledAt`. These fields describe when data was last pulled from the Meta ad account,
not when the account token health check ran.
Campaign filters are applied in `meta-ads-exchange` before pagination. Use `campaignSearch`,
`campaignStatus` and `campaignEffectiveStatus` on the aggregate endpoint, or `search`, `status` and
`effectiveStatus` on the direct campaigns endpoint.

Campaign/adset/ad management:

- `GET /bff/meta/accounts/{accountId}/dashboard?datePreset=last_30d`
- `GET /bff/meta/accounts/{accountId}/campaigns/{campaignId}`
- `PATCH /bff/meta/accounts/{accountId}/campaigns/{campaignId}`
- `POST /bff/meta/accounts/{accountId}/campaigns/{campaignId}/pause`
- `POST /bff/meta/accounts/{accountId}/campaigns/{campaignId}/activate`
- `POST /bff/meta/accounts/{accountId}/adsets/{adSetId}/budget`
- `POST /bff/meta/accounts/{accountId}/campaigns/{campaignId}/adsets` — nowy zestaw reklam w istniejącej kampanii (kraje, budżet dzienny, opcjonalnie reklamy z biblioteki kreacji)
- `POST /bff/meta/accounts/{accountId}/adsets/{adSetId}/ads` — nowa reklama w istniejącym zestawie (plik z biblioteki kreacji panelu)
- `POST /bff/meta/accounts/{accountId}/adsets/{adSetId}/pause`
- `POST /bff/meta/accounts/{accountId}/adsets/{adSetId}/activate`
- `POST /bff/meta/accounts/{accountId}/ads/{adId}/pause`
- `POST /bff/meta/accounts/{accountId}/ads/{adId}/activate`

`/dashboard` is read-model only: it composes command-center campaign and quality rows and does not call live
Meta campaign/insights endpoints. Use explicit management endpoints only for operator-triggered live reads or writes.

Targeting, assets, creatives and launch:

- `GET /bff/meta/accounts/{accountId}/targeting/search?type=adinterest&q=fitness`
- `POST /bff/meta/accounts/{accountId}/assets/images/upload-from-storage`
- `POST /bff/meta/accounts/{accountId}/assets/videos/upload-from-storage`
- `POST /bff/meta/accounts/{accountId}/creatives`
- `POST /bff/meta/accounts/{accountId}/launch/full`
- `POST /bff/meta/accounts/{accountId}/launch/full/async`
- `GET /bff/meta/accounts/{accountId}/launch/full/{requestId}`
- `POST /bff/meta/accounts/{accountId}/launch/full/{requestId}/retry`
- `POST /bff/meta/accounts/{accountId}/launch/full/validate`
- `GET /bff/meta/accounts/{accountId}/instant-experiences`
- `POST /bff/meta/accounts/{accountId}/instant-experiences`

For async launches the frontend should:

1. call `/launch/full/validate`,
2. call `/launch/full/async`,
3. store `requestId`,
4. poll `/launch/full/{requestId}` until `status` is `COMPLETED`, `FAILED`, `CANCELLED` or `EXPIRED`.

If the frontend omits `idempotencyKey`, BFF fills a deterministic key from the account id and normalized launch payload. Re-sending the same async launch returns the existing saga request from `meta-ads-exchange` and does not create a second campaign. A genuinely new launch must change the payload or send a new explicit `idempotencyKey`.

`GET /launch/readiness` jest endpointem typowo frontendowym. Zwraca:

- `canStartWizard`
- `blockers`
- `warnings`
- `safeDefaults` z `publish=false` i statusami `PAUSED`
- obsługiwane formaty kreatywów: `SINGLE_IMAGE`, `SINGLE_VIDEO`, `CAROUSEL`, `COLLECTION`, `DPA_CATALOG`

Frontend powinien wywołać readiness po wyborze konta i po każdym health-checku. Jeżeli Meta zwróci błąd creative/ad o aplikacji w trybie development, frontend powinien pokazać go jako blocker konfiguracji Meta App, a nie jako błąd formularza launchu.

Conversions API and offline events:

- `POST /bff/meta/accounts/{accountId}/conversions/events`
- `POST /bff/meta/accounts/{accountId}/conversions/events/batch`
- `POST /bff/meta/accounts/{accountId}/conversions/offline-events`
- `POST /bff/meta/accounts/{accountId}/conversions/offline-events/batch`
- `GET /bff/meta/accounts/{accountId}/conversions/deduplication?from=&to=`

Custom Audiences and Lookalike Audiences:

- `GET /bff/meta/accounts/{accountId}/audiences`
- `POST /bff/meta/accounts/{accountId}/audiences/custom`
- `POST /bff/meta/accounts/{accountId}/audiences/lookalike`
- `POST /bff/meta/accounts/{accountId}/audiences/lookalike/batch`
- `POST /bff/meta/accounts/{accountId}/audiences/{audienceId}/users`
- `POST /bff/meta/accounts/{accountId}/audiences/{audienceId}/sync`
- `PATCH /bff/meta/accounts/{accountId}/audiences/{audienceId}`
- `DELETE /bff/meta/accounts/{accountId}/audiences/{audienceId}`

Catalogs and DPA:

- `GET /bff/meta/accounts/{accountId}/catalogs`
- `POST /bff/meta/accounts/{accountId}/catalogs`
- `PATCH /bff/meta/accounts/{accountId}/catalogs/{catalogId}`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/sync`
- `DELETE /bff/meta/accounts/{accountId}/catalogs/{catalogId}`
- `GET /bff/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets`
- `PATCH /bff/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}/sync`
- `DELETE /bff/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}`
- `GET /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds`
- `PATCH /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/sync`
- `DELETE /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}`
- `GET /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/uploads`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/uploads/poll`
- `GET /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products`
- `GET /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products/batches`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products/batch`
- `PATCH /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products/{productId}`
- `POST /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products/{productId}/sync`
- `DELETE /bff/meta/accounts/{accountId}/catalogs/{catalogId}/products/{productId}`

Webhook subscriptions:

- `GET /bff/meta/webhooks/subscriptions`
- `POST /bff/meta/webhooks/subscriptions`

Quality ingest and automation:

- `POST /bff/meta/accounts/{accountId}/quality/snapshots`
- `POST /bff/meta/accounts/{accountId}/quality/cohorts`
- `GET /bff/meta/accounts/{accountId}/automation/policies`
- `GET /bff/meta/accounts/{accountId}/automation/policies/{policyId}`
- `POST /bff/meta/accounts/{accountId}/automation/policies`
- `PATCH /bff/meta/accounts/{accountId}/automation/policies/{policyId}`
- `POST /bff/meta/accounts/{accountId}/automation/policies/{policyId}/enable`
- `POST /bff/meta/accounts/{accountId}/automation/policies/{policyId}/disable`
- `DELETE /bff/meta/accounts/{accountId}/automation/policies/{policyId}`
- `POST /bff/meta/accounts/{accountId}/automation/evaluate`
- `GET /bff/meta/accounts/{accountId}/automation/recommendations?status=PENDING_APPROVAL`
- `GET /bff/meta/accounts/{accountId}/automation/recommendations/{recommendationId}`
- `POST /bff/meta/accounts/{accountId}/automation/recommendations/{recommendationId}/approve`
- `POST /bff/meta/accounts/{accountId}/automation/recommendations/{recommendationId}/reject`

Ten BFF nie trzyma encji Meta, nie szyfruje tokenów i nie używa Meta SDK. Te rzeczy zostają w `meta-ads-exchange`.
BFF jest warstwą dla frontendu: agreguje odpowiedzi i przekazuje JWT użytkownika do mikroserwisu domenowego.
Reguły automatyzacji są tylko proxy: BFF normalizuje puste pola formularza do `null`, a decyzje,
role, soft delete i zasada jednej aktywnej polityki per zakres (`GLOBAL_ACCOUNT`, `CAMPAIGN_TYPE`,
`CAMPAIGN`, `PRODUCT`, `BRAND`) są w `meta-ads-exchange`. Dla scope innego niż `GLOBAL_ACCOUNT`
frontend/BFF powinien wysłać `scopeValue`; backend waliduje tę wartość i odrzuca puste scope.

Automation policy payload contract for frontend:

| UI option | `policyScope` | `scopeValue` |
| --- | --- | --- |
| Całe konto | `GLOBAL_ACCOUNT` | omit / `null` |
| Typ kampanii | `CAMPAIGN_TYPE` | `TEST`, `SCALING`, `RETARGETING`, `DPA` |
| Kampania | `CAMPAIGN` | Meta campaign id |
| Produkt | `PRODUCT` | product id from the frontend domain |
| Marka | `BRAND` | brand id from the frontend domain |

Example product-scoped request through BFF:

```http
POST /bff/meta/accounts/{accountId}/automation/policies
Content-Type: application/json

{
  "name": "StrideFix safe scale",
  "description": "Product-specific quality gates before scaling.",
  "policyType": "BALANCED",
  "policyScope": "PRODUCT",
  "scopeValue": "b102e14f-0301-4cb1-806b-171bb8170b82",
  "enabled": true,
  "maxCpa": 80,
  "minRoas": 1.8,
  "scaleRoas": 2.8,
  "maxRefundRate": 0.08,
  "maxChargebackRate": 0.01,
  "minPurchasesForScaling": 5
}
```

When running evaluation from the UI and the user wants stored policies to apply, send an empty body or no
`thresholds` field to `POST /bff/meta/accounts/{accountId}/automation/evaluate`. If `thresholds` is present,
the backend treats it as a one-off override and ignores persisted policies for that evaluation.

Automation execution contract:

```text
frontend form -> BFF proxy -> meta-ads-exchange policy/evaluate -> recommendation -> approve -> Meta command
```

BFF does not decide whether a recommendation should pause an ad set, change budget or rotate a creative.
It forwards the request and response. The domain service maps executable recommendations as:

| Recommendation | Meta command effect |
| --- | --- |
| `CUT_BUDGET` | cut/set ad set daily budget |
| `INCREASE_BUDGET`, `SCALE_WINNER` | increase ad set daily budget |
| `PAUSE_AD_SET`, `STOP_LOSS` | pause ad set |
| `ROTATE_CREATIVE` | switch ad to approved creative |
| `EXPAND_COUNTRIES` | clone winning setup to countries |

UI approve requests should send a stable `idempotencyKey`. Repeating the same approve call for the same
recommendation returns the existing execution from `meta-ads-exchange` and does not perform a second Meta write.
Approving a different recommendation with an already used key is rejected by the backend.

Creating/updating a Meta account:

```http
POST /bff/meta/accounts
Content-Type: application/json

{
  "name": "Sandbox Meta Account",
  "metaAccountId": "act_1000000000000011",
  "currency": "PLN",
  "timezone": "Europe/Warsaw",
  "pixelId": "",
  "pageId": "100000000000006",
  "accessToken": "EAAB..."
}
```

`accessToken` is forwarded to `meta-ads-exchange`, encrypted there and never returned in BFF responses.

Swagger:

```text
http://localhost:8082/swagger-ui.html
```

Swagger/OpenAPI is disabled by default in container-like environments to avoid exposing docs accidentally.
Enable it with profile `test` or env vars:

```bash
SPRINGDOC_API_DOCS_ENABLED=true SPRINGDOC_SWAGGER_UI_ENABLED=true ./gradlew bootRun
```
