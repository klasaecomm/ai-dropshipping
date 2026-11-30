# Meta Ads Exchange

Spring Boot service for working with Meta Marketing API through the Meta Business SDK.

The project currently supports:

- Meta Business SDK configuration through environment variables
- sandbox/test ad account connectivity checks
- read-only Meta data endpoints for a frontend
- local Meta campaign cache refreshed from Meta API every minute
- owner-scoped Meta accounts stored in DB with AES-GCM encrypted tokens
- scheduled Meta account/token health checks every 5 minutes outside local test mode, isolated per account
- Meta targeting search for interests
- MinIO-backed creative asset upload to Meta images/videos
- AdCreative creation and full campaign -> ad set -> creative -> ad launch flow
- paused campaign launch from presets
- transactional outbox pattern for write requests
- RabbitMQ queue transport for asynchronous saga execution
- RabbitMQ command consumer for creating and managing Meta ads objects
- campaign launch saga with request status tracking
- automation rule evaluation for budget, kill, scaling, fatigue and spend guard decisions
- Meta Ads Command Center backend with quality ingest, durable recommendations, approve/reject workflow and BFF dashboard APIs
- Meta Webhooks receiver with verification token, HMAC signature validation, payload-hash replay detection and app subscription automation
- Meta Conversions API event send/audit
- Custom Audiences and Lookalike Audiences create/upload backend
- optional Slack/Telegram alert delivery tracking
- database schema migrations with Liquibase
- Keycloak realm role mapping for `META_ADS_ADMIN`, `META_ADS_BUYER`, `META_ADS_VIEWER` and `META_ADS_SYSTEM`
- OpenTelemetry tracing, Prometheus metrics and trace ids in logs
- Lombok-backed entity/service/controller boilerplate reduction and MapStruct response mapping

## Requirements

- Java 25
- Docker, for local PostgreSQL, RabbitMQ, MinIO, observability and optional app container runtime
- Meta Developers app with Marketing API access
- Meta sandbox ad account for safe testing

## Local Setup

Start local infrastructure:

```bash
docker compose up -d
```

Build and run the application in Docker too:

```bash
docker compose --profile app up --build -d app
```

The `app` profile uses `Dockerfile`, runs the Spring Boot jar as a non-root user and connects the service to
PostgreSQL, RabbitMQ, Keycloak, MinIO and Tempo through compose service names. For production-like runs, override
`META_TOKEN_ENCRYPTION_KEY`, database credentials, Keycloak issuer and storage credentials through environment
variables or a secrets manager.

Local infrastructure UIs:

```text
Keycloak: http://localhost:8081
RabbitMQ:  http://localhost:15672
MinIO:     http://localhost:9001
Prometheus: http://localhost:9090
Grafana: http://localhost:3000
Tempo: http://localhost:3200
```

Default local credentials:

```text
Keycloak admin: admin / admin
Keycloak user:  demo / password
RabbitMQ:       meta-ads / meta-ads
MinIO:          meta-ads / meta-ads-secret
Grafana:        admin / admin
```

Configure Meta sandbox credentials:

```bash
export SPRING_PROFILES_ACTIVE=test
export KEYCLOAK_ISSUER_URI='http://localhost:8081/realms/meta-ads'
export META_TEST_APP_ID='...'
export META_TEST_APP_SECRET='...'
export META_TOKEN_ENCRYPTION_KEY='base64-encoded-16-24-or-32-byte-aes-key'
```

Meta access tokens are not configured through env anymore. Add a Meta account through
`POST /api/meta/accounts`; the token is encrypted and stored in `meta_accounts`.
Calling `POST /api/meta/accounts` again for the same owner and `metaAccountId` updates the existing
account token/metadata instead of creating a duplicate. This is useful for local sandbox token rotation.

For live Marketing API calls, use a user or system-user access token with the required Meta permissions,
for example `ads_read` for reads and `ads_management` for writes. The app access token format
`app_id|app_secret` is not enough to access the sandbox ad account.

The `test` Liquibase context also loads one local sandbox account from
`src/main/resources/db/changelog/data/test-meta-accounts.csv` for `test-user`. This seed exists only for
local development so `/api/meta/accounts` is not empty when using the mock bearer token. Its token value is
an encrypted placeholder, not a real Meta token. The `test` context re-applies this CSV on startup, so a
local failed health check can be reset back to the seeded `ACTIVE/UNKNOWN` state by restarting the app.
If you replace the CSV value, `encrypted_access_token` must be an AES-GCM ciphertext of a real Meta
user/system-user OAuth token encrypted with the configured `META_TOKEN_ENCRYPTION_KEY`.

Run the application:

```bash
./gradlew bootRun
```

Build only the container image:

```bash
docker build -t meta-ads-exchange:local .
```

Run tests:

```bash
./gradlew test
```

## Important Configuration

Base and production profiles keep writes disabled by default:

```yaml
app.meta.write-enabled: false
```

The test profile enables Meta write operations by default:

```yaml
app.meta.write-enabled: true
```

Do not commit real Meta tokens, app secrets or access tokens. Use environment variables.

`meta_accounts` is the source of truth for Meta ad accounts and access tokens.

Token encryption uses AES-GCM:

```yaml
app.meta.token-encryption-key: ${META_TOKEN_ENCRYPTION_KEY}
```

The value must be Base64 for a 16, 24 or 32 byte AES key. API responses never expose `accessToken` or
`encryptedAccessToken`.

Campaign data from Meta is refreshed into local read-model tables by a scheduler. The refresh follows Meta Graph API pagination, so it collects all pages returned by campaign, ad set, ad and insight edges:

```yaml
app.meta.campaign-refresh-enabled: true
app.meta.campaign-refresh-delay-ms: 60000
```

Set `META_CAMPAIGN_REFRESH_ENABLED=false` if you want to disable periodic Meta API reads in a given environment.

Meta API calls are protected by an in-memory per-account rate limiter:

```yaml
app.meta.rate-limit.enabled: true
app.meta.rate-limit.permits-per-minute: 30
app.meta.rate-limit.burst: 10
app.meta.rate-limit.cooldown: PT30M
```

If the local bucket is empty or Meta returns a request-limit error, the API returns `429 META_RATE_LIMITED`
with `Retry-After`. BFF/frontend should stop retrying that account until the header duration passes.

Rate limiting is handled as eventual consistency, not as a distributed transaction with Meta. Normal campaign
detail reads use the local DB cache and do not call Meta live, so a throttled Meta account does not clear or
overwrite already cached campaigns, ad sets, ads or insights. Scheduled sync writes each successful section
separately; if one section is rate-limited, the failed section is reported and the previous cached rows remain
available. A force refresh fetches the selected campaign graph first and only then upserts the local cache, so a
rate limit during the refresh leaves the previous cache visible.

Write flows can still be partially applied in Meta because Meta Marketing API is external and non-transactional.
The full launch saga records created Meta campaign/ad set/creative/ad IDs, compensates failed launches by pausing
created objects, blocks retry until compensation succeeds, and resumes retries from stored IDs. If rate limiting
happens during compensation or readback, the request remains visible as `FAILED` or pending retry and the local
cache may be stale until the next successful sync/force refresh.

Full campaign launch has a validate-only endpoint and a post-create readback step:

```text
POST /api/meta/accounts/{accountId}/launch/full/validate
POST /api/meta/accounts/{accountId}/launch/full
```

`/launch/full/validate` performs local preflight checks without calling Meta write APIs. A successful launch enters `READBACK` after ad creation/publish and refreshes the created campaign, ad sets and ads into the local read model.

Strona reklam: opcjonalne `pageId` (numeryczny identyfikator Strony na Facebooku, 5–30 cyfr) wskazuje Stronę,
z której idą reklamy — np. Stronę marki produktu zamiast Strony konta reklamowego. Działa w:

- `POST /launch/full`, `/launch/full/async`, `/launch/full/validate` — pole `pageId` na poziomie zlecenia, dla wszystkich kreacji;
- `POST /campaigns/{campaignId}/adsets` — pole `pageId` zestawu; dostaje je każda reklama zestawu (reklama ze wskazaną inną Stroną = odmowa);
- `POST /adsets/{adSetId}/ads` — `creative.pageId`; `POST /creatives` — `pageId`.

Bez `pageId` zostaje dotychczasowa Strona konta (`meta_accounts.page_id`). Zły format = odmowa przed jakimkolwiek wywołaniem Meta.
Dla startu i nowego zestawu exchange przed zapisem w Meta sprawdza świeżym odczytem, czy token konta może reklamować z tej Strony
(`/act_…/promote_pages`, potem `/me/accounts` z zadaniem `ADVERTISE`); inaczej `PAGE_NOT_PROMOTABLE` / `PAGE_PROMOTION_UNVERIFIED`.
Ten sam odczyt dla dowolnej Strony: `GET /api/meta/accounts/{id}/page-promotion?pageId=…`. Tożsamość Instagrama nie jest ustawiana —
Meta używa konta powiązanego ze Stroną. Strona jest częścią utrwalonej treści zlecenia (idempotencja: ten sam klucz z inną Stroną = odmowa).

Optional alerts:

```yaml
app.alerts.slack.enabled: false
app.alerts.slack.webhook-url: ""
app.alerts.telegram.enabled: false
app.alerts.telegram.bot-token: ""
app.alerts.telegram.chat-id: ""
app.meta.graph.base-url: "https://graph.facebook.com/v25.0"
app.meta.graph.webhook-verify-token: ""
```

## Observability

Actuator exposes Prometheus metrics at:

```text
GET /actuator/prometheus
```

Local Prometheus scrapes the application from Docker through `host.docker.internal:8080`. Grafana is provisioned with Prometheus and Tempo datasources.

Full launch exposes:

```text
meta_full_launch_total{outcome,step,campaign_type}
meta_full_launch_duration_seconds{outcome,campaign_type}
```

OpenTelemetry tracing is exported through OTLP HTTP:

```bash
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT='http://localhost:4318/v1/traces'
export MANAGEMENT_TRACING_SAMPLING_PROBABILITY='1.0'
```

Application logs include `traceId` and `spanId`, so a failing request can be correlated with Tempo traces:

```text
INFO [meta-ads-exchange,traceId=...,spanId=...]
```

## User Ownership

HTTP endpoints are protected with Keycloak JWT when `app.security.enabled=true`. The application uses the JWT `sub` claim by default as the internal `ownerUserId`.

```yaml
app.security.user-id-claim: sub
```

For the Spring `test` profile, a local mock bearer token is enabled so you can test secured endpoints without Keycloak:

```bash
curl -H 'Authorization: Bearer test-token' \
  http://localhost:8080/api/meta/accounts
```

Defaults:

```yaml
app.security.mock-token.enabled: true
app.security.mock-token.token: test-token
app.security.mock-token.user-id: test-user
app.security.mock-token.roles:
  - META_ADS_ADMIN
  - META_ADS_BUYER
  - META_ADS_VIEWER
  - META_ADS_SYSTEM
```

Campaign launch requests, saga instances, outbox events and queue command executions are stored per user. A user can only read launch request status for records where `owner_user_id` matches their Keycloak user id.

The service does not keep its own `users` table. Keycloak owns identity data, while this microservice stores only the stable owner reference from JWT, usually the `sub` claim, in user-owned tables:

```text
meta_campaign_launch_requests.owner_user_id
saga_instances.owner_user_id
outbox_events.owner_user_id
meta_ads_command_executions.owner_user_id
```

Local Keycloak settings:

```text
realm:  meta-ads
client: meta-ads-exchange
user:   demo / password
```

Get a local access token:

```bash
curl -X POST http://localhost:8081/realms/meta-ads/protocol/openid-connect/token \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'grant_type=password' \
  -d 'client_id=meta-ads-exchange' \
  -d 'username=demo' \
  -d 'password=password'
```

## Database Migrations

Liquibase runs on application startup from:

```text
src/main/resources/db/changelog/db.changelog-master.yaml
```

Hibernate is configured with `ddl-auto: validate`, so JPA validates the schema but does not create or mutate tables. Add new schema changes under `src/main/resources/db/changelog/changes/` and include them from the master changelog.

Meta advertising data is split into logical tables:

```text
meta_campaign_launch_requests campaign launch request status
meta_full_launch_requests     account-scoped full launch request status and step context
meta_campaigns                campaign identity, status and local brand/product/type mapping
meta_ad_sets                  ad set data linked to campaign
meta_ads                      ad data linked to campaign and ad set
meta_campaign_metrics         daily spend, reach, frequency, purchase and ROAS metrics per campaign
meta_accounts                 owner-scoped Meta accounts and encrypted tokens
meta_assets                   MinIO object metadata and Meta image/video upload ids
meta_creatives                local AdCreative write model linked to uploaded assets
meta_ads_command_executions   RabbitMQ command idempotency and recovery status
meta_catalogs                 Meta product catalog create/audit records
meta_product_sets             Meta product set create/audit records for DPA
meta_product_feeds            Meta product feed create/audit records
meta_catalog_products         single Meta catalog product create/audit records
meta_catalog_product_batches  bulk Meta catalog product mutation audit records
meta_instant_experiences      Instant Experience/Canvas create/audit records for collection ads
marketing_quality_snapshots   ingested quality/attribution snapshots for Command Center
marketing_cohorts             ingested order quality cohorts
automation_recommendations    durable recommend-and-approve workflow state
automation_policies           durable scoped automation thresholds
automation_action_executions  approved action execution audit/idempotency
alert_deliveries              Slack/Telegram send attempts and skipped deliveries
outbox_events                 durable transactional outbox events
saga_instances                campaign launch saga state
```

Scheduled refreshes update existing rows instead of inserting duplicates. The main uniqueness rules use Meta ids, for example `(ad_account_id, meta_campaign_id)` for campaigns.

The scheduler refreshes active `meta_accounts` using encrypted DB tokens. Raw Meta access tokens must not be stored outside the encrypted account model or a secrets manager.

Quality snapshots and marketing cohorts are ingested idempotently by their business scope. Re-sending the same snapshot or cohort updates the existing row instead of double-counting spend, revenue, refunds, support tickets or delivery complaints.
PostgreSQL also has null-safe unique indexes for these scopes, so campaign/adset-level rows with missing dimensions cannot be duplicated by concurrent ingest.
Ingest rejects negative spend/revenue/count values, invalid refund/chargeback rates, invalid country codes, clicks greater than impressions and cohort counts that exceed total orders.
When present, `countryCode` must be ISO 3166-1 alpha-2 and is normalized to uppercase before idempotency scope lookup.
Command Center date ranges are inclusive and must satisfy `dateFrom <= dateTo`. Overview contribution margin and
refund-adjusted ROAS are calculated from aggregated money values, so dashboard totals do not depend on rounded
intermediate weighted rates.
Automation evaluation uses the same inclusive date-range rule. Approved recommendation executions are audited as
`FAILED` with `lastError` if the account-scoped Meta command path fails or throws unexpectedly after approval.
Pending recommendations are deduplicated both in the service and in PostgreSQL by
`owner_user_id + meta_account_id + quality_snapshot_id + action`, so concurrent evaluations cannot create duplicate approval work.

## Main Endpoints

Account-scoped Meta API:

```text
POST   /api/meta/accounts
POST   /api/meta/discovery/workspace
GET    /api/meta/accounts
GET    /api/meta/accounts/{id}
POST   /api/meta/accounts/{id}/health-check
DELETE /api/meta/accounts/{id}
GET    /api/meta/accounts/{accountId}/campaigns
GET    /api/meta/accounts/{accountId}/campaigns/{campaignId}
POST   /api/meta/accounts/{accountId}/campaigns/{campaignId}/refresh
PATCH  /api/meta/accounts/{accountId}/campaigns/{campaignId}
PATCH  /api/meta/accounts/{accountId}/campaigns/{campaignId}/status
GET    /api/meta/accounts/{accountId}/campaigns/{campaignId}/adsets
GET    /api/meta/accounts/{accountId}/campaigns/{campaignId}/ads
GET    /api/meta/accounts/{accountId}/campaign-insights?datePreset=last_30d
PATCH  /api/meta/accounts/{accountId}/adsets/{adSetId}
PATCH  /api/meta/accounts/{accountId}/adsets/{adSetId}/status
PATCH  /api/meta/accounts/{accountId}/ads/{adId}
PATCH  /api/meta/accounts/{accountId}/ads/{adId}/status
GET    /api/meta/accounts/{accountId}/targeting/search?type=adinterest&q=fitness
POST   /api/meta/accounts/{accountId}/assets/images/upload-from-storage
POST   /api/meta/accounts/{accountId}/assets/videos/upload-from-storage
POST   /api/meta/accounts/{accountId}/creatives
GET    /api/meta/accounts/{accountId}/instant-experiences
POST   /api/meta/accounts/{accountId}/instant-experiences
POST   /api/meta/accounts/{accountId}/launch/full
POST   /api/meta/accounts/{accountId}/launch/full/async
GET    /api/meta/accounts/{accountId}/launch/full/{requestId}
POST   /api/meta/accounts/{accountId}/launch/full/{requestId}/retry
POST   /api/meta/accounts/{accountId}/quality/snapshots
POST   /api/meta/accounts/{accountId}/quality/cohorts
GET    /api/meta/accounts/{accountId}/automation/policies
GET    /api/meta/accounts/{accountId}/automation/policies/{policyId}
POST   /api/meta/accounts/{accountId}/automation/policies
PATCH  /api/meta/accounts/{accountId}/automation/policies/{policyId}
POST   /api/meta/accounts/{accountId}/automation/policies/{policyId}/enable
POST   /api/meta/accounts/{accountId}/automation/policies/{policyId}/disable
DELETE /api/meta/accounts/{accountId}/automation/policies/{policyId}
POST   /api/meta/accounts/{accountId}/automation/evaluate
GET    /api/meta/accounts/{accountId}/automation/recommendations
GET    /api/meta/accounts/{accountId}/automation/recommendations/{id}
POST   /api/meta/accounts/{accountId}/automation/recommendations/{id}/approve
POST   /api/meta/accounts/{accountId}/automation/recommendations/{id}/reject
GET    /api/meta/accounts/{accountId}/command-center/overview?dateFrom=&dateTo=
GET    /api/meta/accounts/{accountId}/command-center/campaigns?page=0&size=20&search=&status=&effectiveStatus=
GET    /api/meta/accounts/{accountId}/command-center/adsets?page=0&size=20&search=&campaignId=&status=&effectiveStatus=
GET    /api/meta/accounts/{accountId}/command-center/quality
GET    /api/meta/accounts/{accountId}/command-center/cohorts
GET    /api/meta/webhooks?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
POST   /api/meta/webhooks
GET    /api/meta/webhooks/subscriptions
POST   /api/meta/webhooks/subscriptions
POST   /api/meta/accounts/{accountId}/conversions/events
POST   /api/meta/accounts/{accountId}/conversions/events/batch
POST   /api/meta/accounts/{accountId}/conversions/offline-events
POST   /api/meta/accounts/{accountId}/conversions/offline-events/batch
GET    /api/meta/accounts/{accountId}/conversions/deduplication?from=&to=
GET    /api/meta/accounts/{accountId}/catalogs
POST   /api/meta/accounts/{accountId}/catalogs
PATCH  /api/meta/accounts/{accountId}/catalogs/{catalogId}
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/sync
DELETE /api/meta/accounts/{accountId}/catalogs/{catalogId}
GET    /api/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets
PATCH  /api/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}/sync
DELETE /api/meta/accounts/{accountId}/catalogs/{catalogId}/product-sets/{productSetId}
GET    /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds
PATCH  /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/sync
DELETE /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}
GET    /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/uploads
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/feeds/{feedId}/uploads/poll
GET    /api/meta/accounts/{accountId}/catalogs/{catalogId}/products
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/products
GET    /api/meta/accounts/{accountId}/catalogs/{catalogId}/products/batches
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/products/batch
PATCH  /api/meta/accounts/{accountId}/catalogs/{catalogId}/products/{productId}
POST   /api/meta/accounts/{accountId}/catalogs/{catalogId}/products/{productId}/sync
DELETE /api/meta/accounts/{accountId}/catalogs/{catalogId}/products/{productId}
GET    /api/meta/accounts/{accountId}/audiences
POST   /api/meta/accounts/{accountId}/audiences/custom
PATCH  /api/meta/accounts/{accountId}/audiences/{audienceId}
POST   /api/meta/accounts/{accountId}/audiences/{audienceId}/sync
DELETE /api/meta/accounts/{accountId}/audiences/{audienceId}
POST   /api/meta/accounts/{accountId}/audiences/{audienceId}/users
POST   /api/meta/accounts/{accountId}/audiences/lookalike
POST   /api/meta/accounts/{accountId}/audiences/lookalike/batch
```

`GET /campaigns/{campaignId}` and child-detail reads return the local read model. Use
`POST /campaigns/{campaignId}/refresh` only when the BFF/UI must force a fresh Meta read for that
campaign, its ad sets and its ads; the response is stored back into the same local cache.

`GET /command-center/overview` also returns read-model freshness timestamps:
`lastMetaDataPulledAt`, `lastCampaignsPulledAt`, `lastAdSetsPulledAt`, `lastAdsPulledAt`,
`lastInsightsPulledAt`. They are computed from the latest `last_synced_at` stored after pulling
campaigns, ad sets, ads and insights from the Meta ad account.
Campaign and ad set read-model endpoints support server-side filters. Campaigns can be filtered by
`search`, `status` and `effectiveStatus`; ad sets additionally accept `campaignId`. `search`
matches name and Meta IDs and works with pagination.

`POST /launch/full/async` returns an accepted saga request. BFF/frontend should persist `requestId` and poll `GET /launch/full/{requestId}` until a terminal status is returned. The response exposes `status`, `currentStep`, created Meta object ids, compensation state and `errorMessage`.

For async retries or double-clicks, reuse the same `idempotencyKey` for the same business operation. The service scopes duplicate protection by owner, Meta account and `idempotencyKey`; a matching replay returns the existing request and does not create another Meta campaign.

Remote Meta endpoints use the encrypted token stored in `meta_accounts`. If a health check marks the account as `ERROR`
with `PERMISSION_MISSING` or `INVALID`, read/write calls that would hit Graph API return `409 INVALID_STATE` locally
until the token is replaced with `POST /api/meta/accounts` and the account health-check passes again.

`POST /api/meta/discovery/workspace` is the pre-save Business Center discovery flow. It accepts a pasted
Meta user/system-user token for that single request, reads `/me`, `/me/businesses`,
`/me/adaccounts`, `/me/accounts` and business-owned/client resources, and returns selectable
businesses, ad accounts, pages, pixels, catalogs and partial errors. It does not store or return the token.
If Meta or the local guard throttles the account, remote Meta endpoints return `429 META_RATE_LIMITED` with
`Retry-After`; BFF should surface that state and avoid immediate retries.
The UI should prefer polling existing saga requests over resubmitting writes. If a user presses launch twice,
the same business operation must reuse the same `idempotencyKey`; a different key intentionally means a new
business operation and may create another Meta campaign after cooldown.
For local sandbox work on the `test` profile, the seeded account is loaded from
`src/main/resources/db/changelog/data/test-meta-accounts.csv`; restart the app to re-apply the dev seed.
That CSV only works for live Meta calls after `encrypted_access_token` contains a real encrypted Meta
OAuth token, not an app access token or placeholder.

Roles:

```text
META_ADS_ADMIN   manage accounts and tokens
META_ADS_BUYER   launch campaigns, upload assets and create creatives/ads
META_ADS_VIEWER  read accounts, targeting and metrics
META_ADS_SYSTEM  technical queue/service-account operations
```

Keycloak `realm_access.roles` are mapped to Spring Security `ROLE_*` authorities.

Account-scoped operations use the authenticated Keycloak `sub` as `ownerUserId`.
All Meta API calls use `meta_accounts` and encrypted DB tokens.

Swagger UI is enabled only for the Spring `test` profile:

```text
http://localhost:8080/swagger-ui.html
http://localhost:8080/v3/api-docs
```

## Current Functional Scope

Implemented as backend/API:

```text
DONE     OAuth2 Resource Server, Keycloak role mapping and owner scoping
DONE     Meta account CRUD without exposing tokens
DONE     AES-GCM token encryption and token/account health checks
DONE     Meta targeting search for interests
DONE     MinIO-backed image/video asset upload to Meta
DONE     Creative asset validation for relative storage keys, supported MIME types, size and optional SHA-256 checksum
DONE     AdCreative creation for single image, single video, carousel, collection and DPA catalog formats
DONE     AdCreative/full launch validation for absolute http/https landing URLs and Meta CTA tokens
DONE     Full launch pre-write validation rejects non-uploaded or non-image creative assets before creating Meta objects
DONE     Full launch pre-write validation rejects malformed targeting/promoted-object JSON before creating Meta objects
DONE     Full launch placement targeting for publisher platforms and Facebook/Instagram/Messenger/Audience Network positions
DONE     Full launch executor with campaign/adset/creative/ad steps, optional publish activation and DB status
DONE     Async full launch accepted flow through transactional outbox and RabbitMQ queue `meta.ads.full-launch`
DONE     Full launch HTTP idempotency by owner/account/idempotencyKey, with safe duplicate replay and payload-conflict rejection
DONE     Full launch retry recovery for stale PROCESSING requests after the timeout window
DONE     Full launch compensation audit stores created Meta object IDs and pauses created ads/adsets/campaign after failed launch
DONE     Full launch retry resumes from stored Meta campaign/adset/creative/ad IDs instead of recreating completed earlier steps
DONE     Full launch automatic backoff retry scheduler re-enqueues due failed requests through outbox/RabbitMQ
DONE     SALES launch defaults for conversion ad sets: OFFSITE_CONVERSIONS plus PURCHASE promoted object from account pixel
DONE     Non-SALES full launch ad sets omit promoted_object unless explicitly provided
DONE     Account-scoped campaign management for BFF reads, status changes and ad set budgets
DONE     Local validation for management statuses, non-empty updates, positive budgets and country expansion country codes before Meta writes
DONE     RabbitMQ command consumer with DB-backed `metaAccountId`, idempotency and timeout recovery
DONE     Meta read endpoints and one-minute read-model refresh
DONE     Quality/cohort HTTP ingest for attribution and order-quality signals
DONE     Durable recommend-and-approve automation workflow
DONE     Automation recommendation engine for budget/kill/scale/fatigue/spend guard
DONE     Kill/scaling gates use contribution margin, MER and order-quality signals instead of Meta ROAS alone
DONE     Scaling requires refund-adjusted ROAS to stay above the scaling threshold
DONE     Scaling requires a minimum purchase volume before a winner can be recommended
DONE     Spend guard blocks scaling recommendations for the same snapshot
DONE     Stop-loss/kill recommendations suppress softer budget-cut recommendations for the same snapshot
DONE     Approved action execution for budget changes, pause, country expansion and creative rotation
DONE     Command Center dashboard API for BFF
DONE     Meta webhooks receiver with HMAC, JSON payload validation, duplicate payload audit, parsed `entry[].changes[]` change audit, campaign/ad set/ad read-model update processor and processing retry/dead-letter worker, Conversions API single/batch/offline audit/send plus retry worker, Custom Audiences and Lookalike Audiences MVP
DONE     Meta product catalog lifecycle MVP: create/update/delete/manual sync/scheduled sync for root catalogs, product sets, product feeds and single catalog products for DPA setup
DONE     Instant Experience lifecycle MVP: create page canvas elements and canvas, then use metaCanvasId as collection instantExperienceId
DONE     CAPI `eventId` idempotency for already sent events within owner/account/source/event name scope
DONE     CAPI required event-time with 7-day freshness, action-source, website event-source URL and user-data validation before Meta calls
DONE     CAPI `fbp`/`fbc` (browser `_fbp`/`_fbc` or click id from `fbclid`) sent unhashed in `user_data`
DONE     CAPI Limited Data Use `data_processing_options` mapping and validation
DONE     CAPI batch send endpoint, retry metadata and scheduled retry worker for failed events
DONE     CAPI offline dataset send endpoints and browser/server/offline event-id deduplication report
DONE     Field-aware hashing for CAPI email/phone/external id and Custom Audience user uploads, including preserving already SHA-256 hashed audience values
DONE     Custom Audience create/update/delete/status sync, schema normalization/allow-listing and Lookalike single/batch create with country/ratio validation before Meta calls
DONE     Optional Slack/Telegram alert delivery tracking with long message/error truncation
DONE     Prometheus, Tempo/OpenTelemetry and Grafana local observability
DONE     Full launch is step-tracked, idempotent, outbox/RabbitMQ-backed, compensated on failure, resumable from stored Meta IDs and automatically retried with backoff
DONE     RabbitMQ listener retry, dead-letter queues and publisher confirms for outbox publishing
DONE_BACKEND Campaign type `DPA` launches catalog creatives with `product_set_id` promoted objects; catalog/product setup has backend MVP, while commerce product ownership remains external
DONE_BACKEND Product/order/support quality ingest API and storage
EXTERNAL BFF facade lives in `bff-ai-marketing`; frontend screens still live outside this repo
NOT YET  AI creative generation and richer business-specific webhook processors beyond campaign/ad set/ad read-model updates
```

Implementation stages:

```text
DONE     foundation, security, encrypted Meta accounts, read models, RabbitMQ command idempotency
DONE     Command Center backend: quality ingest, recommendations, approve/reject, alerts, dashboard API
DONE     growth integrations MVP: webhooks receiver and processing worker, generic webhook change extraction with campaign/ad set/ad read-model updates, single/batch/offline CAPI send with retry worker and dedup report, Custom Audience create/update/delete/status sync/users upload, Lookalike single/batch create
DONE     creative variants: single image, single video, carousel, collection, DPA catalog and placement customization rules for placement-specific creative variants
DONE     full launch orchestration: sync and async accepted flows, failure compensation, retry resume from stored IDs and automatic backoff retry worker
DONE     RabbitMQ resilience: bounded listener retry, per-consumer DLQs and outbox publisher confirms
PARTIAL  catalogs/audiences/CAPI: API calls and audit exist; audience manual lifecycle and scheduled status sync exist; root catalog/product-set/feed/product update/delete/manual sync/scheduled sync, feed upload polling and bulk catalog product mutation exist; CAPI offline dataset send and dedup reporting exist, while richer Events Manager diagnostics are still external
EXTERNAL commerce/support data sources and frontend UI
```

The detailed status matrix is in `docs/index.adoc`.

Automation:

```text
GET  /api/automation/capabilities
POST /api/automation/rules/evaluate
POST /api/meta/accounts/{accountId}/automation/evaluate
POST /api/meta/accounts/{accountId}/automation/recommendations/{id}/approve
```

The non-account-scoped automation utility endpoints still require one of the Meta Ads realm roles.

Automation policies are durable per Meta account and can be scoped with `policyScope`:
`GLOBAL_ACCOUNT`, `CAMPAIGN_TYPE`, `CAMPAIGN`, `PRODUCT` or `BRAND`. Only one policy can be enabled
for the same owner/account/scope/scopeValue; enabling one scoped policy disables the previous active policy
for that exact scope. Evaluation threshold precedence is: request `thresholds`, then the most specific matching
active policy (`CAMPAIGN`, `PRODUCT`, `BRAND`, `CAMPAIGN_TYPE`, `GLOBAL_ACCOUNT`), then `RuleThresholds.defaults()`.
PostgreSQL also enforces this with the partial unique index `uk_automation_policy_active_scope`, so concurrent
enable/create requests cannot leave two active policies for the same scope. Non-global scopes require `scopeValue`;
`CAMPAIGN_TYPE` is normalized and validated against `TEST`, `SCALING`, `RETARGETING` and `DPA`.
Policy writes require `META_ADS_ADMIN`; read is available to admin, buyer and viewer roles.

Policy scope reference:

```text
GLOBAL_ACCOUNT  default for all snapshots on the Meta account; do not send scopeValue
CAMPAIGN_TYPE   applies to TEST, SCALING, RETARGETING or DPA campaign type snapshots
CAMPAIGN        applies to one Meta campaign id from the local campaign cache
PRODUCT         applies to quality snapshots ingested with that productId
BRAND           applies to quality snapshots ingested with that brandId
```

Automation execution flow:

```text
automation_policy -> /automation/evaluate -> automation_recommendation -> approve -> automation_action_execution -> MetaAdsCommand
```

The system is intentionally `recommend + approve`, not autopilot. Evaluation only writes
recommendations. A Meta write happens only after `POST /recommendations/{id}/approve`.

Executable recommendation mapping:

```text
CUT_BUDGET       -> CUT_ADSET_DAILY_BUDGET
INCREASE_BUDGET  -> INCREASE_ADSET_DAILY_BUDGET
SCALE_WINNER     -> INCREASE_ADSET_DAILY_BUDGET
PAUSE_AD_SET     -> PAUSE_ADSET
STOP_LOSS        -> PAUSE_ADSET
ROTATE_CREATIVE  -> ROTATE_CREATIVE
EXPAND_COUNTRIES -> CLONE_WINNER_TO_COUNTRY
ALERT / KEEP     -> informational only, cannot be approved
```

Approve is idempotent by `ownerUserId + idempotencyKey`. Repeating the same approve request for the same
recommendation returns the existing execution and does not call Meta again. Reusing the same idempotency key
for another recommendation is rejected.

Actions that touch Meta require a concrete Meta target in the evaluated snapshot. Adset budget, pause, stop-loss,
scaling and country expansion require `metaAdsetId`; creative rotation requires `metaAdId`. If only campaign-level
metrics are available, the service stores an `ALERT` instead of creating a non-executable action.

Example product-scoped policy:

```json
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

`/automation/evaluate` can receive `expansionCountryCodes` to create country-expansion recommendations for healthy winners.

RabbitMQ command queue:

```text
exchange:      meta.ads.exchange
dlx:           meta.ads.exchange.dlx
routing key:   meta.ads.command
queue:         meta.ads.commands
dead-letter:   meta.ads.commands.dlq
```

RabbitMQ consumers use bounded Spring AMQP retry and dead-letter failed messages after retry exhaustion. Outbox publishing waits for correlated publisher confirms when `app.rabbitmq.publisher-confirm-timeout` is positive, so a broker nack keeps the outbox event retryable instead of being marked as published.

## Example: Full Launch

```bash
curl -X POST http://localhost:8080/api/meta/accounts/{accountId}/launch/full \
  -H 'Authorization: Bearer test-token' \
  -H 'Content-Type: application/json' \
  -d '{"name":"Sandbox sales launch","brandId":"brand-1","productId":"product-1","campaignType":"TEST","preset":"SALES","publish":false,"adSets":[],"creatives":[],"ads":[]}'
```

`publish` defaults to `false`, so the service creates campaign, ad sets and ads as `PAUSED` for review in Meta Ads Manager. Set `"publish": true` only when the payload is ready to go live; after successful ad creation the service activates ads first, then ad sets, then the campaign.

## Example: Publish A Queue Command

Publish through RabbitMQ Management API:

```bash
curl -u meta-ads:meta-ads \
  -H 'Content-Type: application/json' \
  -X POST http://localhost:15672/api/exchanges/%2F/meta.ads.exchange/publish \
  -d '{
    "routing_key": "meta.ads.command",
    "payload": "{\"eventId\":\"event-1\",\"ownerUserId\":\"test-user\",\"idempotencyKey\":\"create-campaign-order-1\",\"metaAccountId\":\"9a61c623-6283-4b7d-a799-14372e7f0f03\",\"type\":\"CREATE_CAMPAIGN\",\"campaignName\":\"Queue campaign\",\"preset\":\"SALES\"}",
    "payload_encoding": "string",
    "properties": {
      "content_type": "application/json"
    }
  }'
```

Supported command types:

```text
CREATE_CAMPAIGN
PAUSE_ADSET
SET_ADSET_DAILY_BUDGET
INCREASE_ADSET_DAILY_BUDGET
CUT_ADSET_DAILY_BUDGET
CLONE_WINNER_TO_COUNTRY
ROTATE_CREATIVE
PAUSE_AD
```

Queue commands are idempotent by `idempotencyKey`. `eventId` identifies one delivered message, while `idempotencyKey` identifies the business effect. If RabbitMQ delivers the same business operation more than once, even with different `eventId` values, the application stores the first execution in `meta_ads_command_executions` and ignores later duplicates.

Example: if five events with different `eventId` values reuse `idempotencyKey=payment-123`, the business effect runs once, not five times.

If command execution throws an unexpected exception, the execution is marked as `FAILED` instead of staying in `PROCESSING`. Stored command result messages are truncated to the `result_message` column limit, so long Meta Graph API errors do not break failure persistence. A scheduled recovery job also marks stale `PROCESSING` commands as `FAILED` after `app.meta.command-processing-timeout` to avoid permanently stuck idempotency records. This recovery does not automatically re-run Meta side effects; a real new operation should use a new `idempotencyKey`.

For queue commands, the producer must set `ownerUserId` from the Keycloak subject/user id and `metaAccountId`
from the owner-scoped `meta_accounts` record because RabbitMQ messages do not automatically carry the HTTP bearer token.

## Documentation

Full architecture documentation is in [docs/index.adoc](docs/index.adoc).

## Selected Meta Ads Extensions

Current selected scope from the Meta Ads extension list is tracked in `docs/index.adoc`:

- `1` Audience Manager
- `2` Insights / Reporting
- `3` Campaign Editing / Management
- `4` Creative Library
- `6` DPA / Catalog Ads
- `9` Rate Limit / Quota Manager

Skipped items are kept in the same docs as backlog: richer advanced creative variants, deeper Pixel/CAPI diagnostics UI, stronger rules authoring/rollback UX and webhook operations UI.
