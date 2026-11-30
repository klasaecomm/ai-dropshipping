# Integration services

Three Spring Boot services (Java 25, Gradle) that connect the panel to AliExpress and to Meta Marketing API.
The panel does not call AliExpress or Meta directly: every supplier and ad operation goes over HTTP to
`bff-ai-marketing`, which forwards it to one of the two exchange services.

| Service | Role | Port | State |
| --- | --- | --- | --- |
| `bff-ai-marketing` | Backend-for-frontend. One base URL for the panel (`/bff/aliexpress/**`, `/bff/meta/**`), order idempotency and read model, Polish address checks before an AliExpress order. | 8082 | PostgreSQL (H2 in memory when `DB_URL` is not set) |
| `meta-ads-exchange` | Meta Marketing API client: encrypted account tokens, campaign launch saga, read models, insights, Conversions API, automation rules. | 8080 | PostgreSQL, RabbitMQ, S3-compatible bucket |
| `aliexpress-exchange` | AliExpress Open Platform client: product search and details, shipping quotes, product-to-SKU mappings, dropshipping orders, OAuth token storage and refresh. | 8080 | PostgreSQL |

```text
panel ──HTTP, Bearer BFF_AUTH_TOKEN──▶ bff-ai-marketing ──Bearer META_ADS_EXCHANGE_SERVICE_TOKEN──▶ meta-ads-exchange ──▶ graph.facebook.com
                                             │                                                          │   ├─ PostgreSQL, RabbitMQ, S3 bucket
                                             │                                                          └─▶ panel /api/meta/creative-source (creative files)
                                             ├──Bearer ALIEXPRESS_EXCHANGE_SERVICE_TOKEN──▶ aliexpress-exchange ──▶ api-sg.aliexpress.com
                                             │                                                  └─ PostgreSQL
                                             ├─ PostgreSQL
                                             └─▶ address cache service (optional, not included) and OpenStreetMap Nominatim
```

The exchange services do not call each other. Only `bff-ai-marketing` needs to be reachable by the panel;
the exchanges need to be reachable only by the BFF, except the AliExpress OAuth callback (see below).

## What the panel calls

The panel reads `ALIEXPRESS_BFF_URL` and `META_BFF_URL`. Both point to `bff-ai-marketing`; each falls back to the
other when unset. All requests carry `Authorization: Bearer <token>`.

AliExpress (prefix `/bff/aliexpress`; the research tools take the prefix from `ALIEXPRESS_API_PREFIX`):

| Method and path | Panel code |
| --- | --- |
| `POST /text-search` `{keyword, productCount, page?}` | `backend/research-tools.ts` |
| `POST /image-search` `{imageBase64, ...}` | `backend/research-tools.ts` |
| `GET /products/{productId}/details` | `research-tools.ts`, `supplier-refresh.ts` |
| `GET /products/{productId}/variants` | `research-tools.ts`, `supplier-refresh.ts` |
| `GET /products/{productId}/variants/{skuId}/shipping-options?countryIsoCode&quantity&shipFromCountryIsoCode` | `research-tools.ts` |
| `GET /products/{productId}/variants/{skuId}/delivery-options?countryIsoCode&quantity` | `research-tools.ts` |
| `GET /products/{productId}/variants/{skuId}/market-quote?countryIsoCode&quantity&shipFromCountryIsoCode` | `market-shipping.ts` |
| `GET /product-sourcing/{localProductId}` | `commerce-checkout.ts` |
| `GET` and `POST /product-sourcing/{localProductId}/sources/{sourceId}/shipping-options` | `commerce-checkout.ts` |
| `POST /product-mappings`, `PATCH /product-mappings/{sourceId}` `{enabled}` | `commerce-fulfillment.ts`, `commerce-builder.ts` |
| `POST /orders` (headers `Idempotency-Key`, `X-Correlation-ID`) | `commerce-fulfillment.ts` |
| `GET /orders/{aliExpressOrderId}/status`, `GET /orders/{aliExpressOrderId}/tracking` | `commerce-supplier-sync.ts`, `commerce-supplier-pay.ts` |

Meta (prefix `/bff/meta/accounts/{accountId}`, where `accountId` is the UUID of the account row in
`meta-ads-exchange`, not the `act_…` id):

| Method and path | Panel code |
| --- | --- |
| `GET /bff/meta/accounts`, `GET /` | `meta-link.ts`, `meta-ads.ts`, `meta-insights.ts`, `campaign-*.ts` |
| `GET /launch/readiness` | `meta-launch.ts` |
| `POST /launch/full/validate`, `POST /launch/full/async` | `meta-launch.ts` |
| `GET /launch/full/{requestId}`, `GET /launch/full/by-key?idempotencyKey=` | `meta-launch.ts` |
| `GET /command-center/campaigns?page&size` | `meta-ads.ts` |
| `GET /campaign-insights?from&to&level` | `meta-insights.ts` |
| `GET` and `PATCH /campaigns/{campaignId}` (`name`, `dailyBudget`) | `meta-launch.ts`, `meta-rename.ts`, `meta-ads.ts` |
| `GET /campaigns/{campaignId}/hierarchy`, `POST /campaigns/{campaignId}/refresh` | `meta-launch.ts`, `meta-autostop.ts`, `campaign-*.ts`, `product-finale.ts` |
| `POST /campaigns/{campaignId}/adsets`, `POST /adsets/{adSetId}/ads` | `meta-launch.ts`, `campaign-additions.ts` |
| `POST /{campaigns,adsets,ads}/{id}/{pause,activate}` | `meta-ads.ts`, `product-finale.ts` |
| `POST /adsets/{adSetId}/budget`, `PATCH /ads/{adId}` (`name`) | `meta-ads.ts`, `meta-rename.ts` |
| `GET /page-promotion?pageId`, `POST /page-access?pageId` | `campaign-panel.ts` |
| `POST /conversions/events` | `commerce-meta.ts`, `store-meta-events.ts` |

`bff-ai-marketing/README.md`, `bff-ai-marketing/docs/` and `aliexpress-exchange/docs/api.adoc` describe the
request and response bodies. Anyone replacing a service with their own implementation has to keep these routes
and bodies.

`meta-ads-exchange` calls back into the panel for creative files: `POST <APP_CREATIVE_SOURCE_URL>` with header
`x-creative-source-key: HMAC-SHA256(META_QUALITY_SOURCE_KEY, "meta-creative-source:v1")` in hex. The panel accepts
it on `/api/meta/creative-source` only when the request `Host` ends with `INTERNAL_HOST_SUFFIX` and its
`META_CREATIVE_SOURCE_KEY` equals the exchange's `META_QUALITY_SOURCE_KEY` (at least 32 characters).

## External accounts and keys

Meta:

- A Meta developer app with Marketing API access (`META_APP_ID`, `META_APP_SECRET`). The secret is needed only with
  `META_APP_SECRET_PROOF_ENABLED=true` and for webhook signature checks.
- An ad account (`act_…`), a Facebook Page and a pixel the token can use.
- A user or system-user access token with `ads_read` and `ads_management`; reading Page access through a business
  also needs `business_management`. An app token (`app_id|app_secret`) is not enough.
- The token is not an environment variable. It is sent once with `POST /bff/meta/accounts`
  (`name`, `metaAccountId`, `currency`, `timezone`, `pixelId`, `pageId`, `accessToken`); `meta-ads-exchange` stores
  it encrypted with `META_TOKEN_ENCRYPTION_KEY` and never returns it. The response `id` is the value for the panel's
  `META_ACCOUNT_ID`. Without `META_ACCOUNT_ID` the panel uses the only active account that has a pixel and a Page.
- Writes to Meta are off until `META_API_WRITE_ENABLED=true`. The panel creates campaigns, ad sets and ads as
  `PAUSED` and activates them in a separate step.

AliExpress:

- An app on AliExpress Open Platform with the dropshipping API (`ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`).
- An access token for the AliExpress buyer account that pays for orders. Either open
  `GET /bff/aliexpress/oauth/authorize` (returns the AliExpress consent URL) and let AliExpress redirect to
  `ALIEXPRESS_OAUTH_CALLBACK_URL`, which must be the public HTTPS address of
  `aliexpress-exchange` `/api/aliexpress/oauth/callback` registered in the app console; or seed the first token with
  `ALIEXPRESS_ACCESS_TOKEN` / `ALIEXPRESS_REFRESH_TOKEN`. Tokens are stored in PostgreSQL and refreshed automatically.
- The AliExpress Java SDK jar for the app, see `aliexpress-exchange/libs/README.md`.
- Orders are created unpaid unless `ALIEXPRESS_TRY_TO_PAY_ENABLED=true`.

## Authentication

None of the services needs an identity provider to run with the panel.

- `bff-ai-marketing`: with `APP_SECURITY_MOCK_TOKEN_ENABLED=true` a request whose bearer token equals
  `APP_SECURITY_MOCK_TOKEN_TOKEN` (or one of `APP_SECURITY_MOCK_TOKEN_EXTRA_TOKENS`) is authenticated as
  `APP_SECURITY_MOCK_TOKEN_USER_ID` with `APP_SECURITY_MOCK_TOKEN_ROLES`, and JWT validation is not configured at all.
  This is how the panel authenticates; the name is historical. Without it the BFF validates JWTs from
  `KEYCLOAK_ISSUER_URI` (realm roles in `realm_access.roles`), and optionally Supabase access tokens.
- `meta-ads-exchange`: the same mock-token filter (`APP_SECURITY_MOCK_TOKEN_*`) runs before JWT validation and removes
  the header, so the issuer in `KEYCLOAK_ISSUER_URI` is not contacted for these requests. The value must equal the
  BFF's `META_ADS_EXCHANGE_SERVICE_TOKEN`. `meta-ads-exchange/docker-compose.yml` has a local Keycloak realm for
  standalone development with JWTs.
- `aliexpress-exchange`: a single shared bearer token, `ALIEXPRESS_EXCHANGE_SERVICE_TOKEN`, the same value on both
  sides. `/api/aliexpress/oauth/callback`, `/actuator/health` and `/actuator/prometheus` are public, so publish only
  the callback path when the service has to be reachable from the internet.

## Running with the panel

`docker-compose.integrations.yml` adds the services to the root `docker-compose.yml` and sets the panel variables.
Run from the repository root:

```bash
docker compose -f docker-compose.yml -f services/docker-compose.integrations.yml up -d --build
# with aliexpress-exchange (needs services/aliexpress-exchange/libs/aliexpress-gop-sdk.jar):
docker compose -f docker-compose.yml -f services/docker-compose.integrations.yml --profile aliexpress up -d --build
```

Values it reads from `.env` (generate random values, e.g. `openssl rand -hex 32`):

| Variable | Used for |
| --- | --- |
| `POSTGRES_PASSWORD` | Already used by the panel; also the password of the three service databases |
| `BFF_AUTH_TOKEN` | Panel → BFF bearer token |
| `META_ADS_EXCHANGE_SERVICE_TOKEN` | BFF → meta-ads-exchange bearer token |
| `ALIEXPRESS_EXCHANGE_SERVICE_TOKEN` | BFF → aliexpress-exchange bearer token |
| `META_CREATIVE_SOURCE_KEY` | Shared key for creative downloads (32+ characters) |
| `META_TOKEN_ENCRYPTION_KEY` | AES key for stored Meta tokens: base64 of 16, 24 or 32 bytes (`openssl rand -base64 32`) |
| `RABBITMQ_PASSWORD` | RabbitMQ user `meta-ads` |
| `META_STORAGE_SECRET_KEY` | MinIO root password for the creative bucket (8+ characters) |
| `META_APP_ID`, `META_APP_SECRET`, `META_APP_SECRET_PROOF_ENABLED`, `META_API_WRITE_ENABLED` | Optional, Meta app |
| `META_ACCOUNT_ID` | Optional, see above |
| `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET`, `ALIEXPRESS_OAUTH_CALLBACK_URL`, `ALIEXPRESS_TRY_TO_PAY_ENABLED`, `ALIEXPRESS_EXCHANGE_PORT` | Optional, AliExpress |

Without the `aliexpress` profile the BFF starts, but its AliExpress routes fail because `aliexpress-exchange` is not
running. Without a Meta account the panel reports that no Meta account is connected.

Standalone runs are possible too: each service has `./gradlew bootRun` with defaults for `localhost`;
`aliexpress-exchange` has a `sandbox` profile (H2 and an in-memory order adapter, see
`aliexpress-exchange/docs/aliexpress-sandbox-contract.md`).

## Configuration

Every variable referenced in the services' `application*.yml`, with the default from that file.

### bff-ai-marketing

| Variable | Default | Meaning |
| --- | --- | --- |
| `SERVER_PORT` | `8082` | HTTP port |
| `DB_URL`, `DB_USERNAME`, `DB_PASSWORD`, `DB_DRIVER` | H2 in memory, `sa`, empty, `org.h2.Driver` | Database; for PostgreSQL set a `jdbc:postgresql://` URL and `org.postgresql.Driver` |
| `KEYCLOAK_ISSUER_URI` | `http://localhost:8081/realms/meta-ads` | JWT issuer, used only when the mock token is disabled |
| `APP_SECURITY_MOCK_TOKEN_ENABLED` | `false` | Service-token mode, see Authentication |
| `APP_SECURITY_MOCK_TOKEN_TOKEN`, `APP_SECURITY_MOCK_TOKEN_EXTRA_TOKENS` | empty | Accepted bearer tokens (extra: comma separated) |
| `APP_SECURITY_MOCK_TOKEN_USER_ID`, `APP_SECURITY_MOCK_TOKEN_ROLES` | `test-user`, all `META_ADS_*` roles | Principal for those tokens |
| `APP_SECURITY_CORS_ALLOWED_ORIGINS`, `APP_SECURITY_CORS_ALLOWED_ORIGIN_PATTERNS`, `APP_SECURITY_CORS_ALLOWED_METHODS`, `APP_SECURITY_CORS_ALLOWED_HEADERS` | local dev origins and Lovable patterns | CORS for browser clients; the panel calls server to server and does not need CORS |
| `META_ADS_EXCHANGE_BASE_URL`, `META_ADS_EXCHANGE_SERVICE_TOKEN` | `http://localhost:8080`, empty | meta-ads-exchange address and token |
| `ALIEXPRESS_EXCHANGE_BASE_URL`, `ALIEXPRESS_EXCHANGE_SERVICE_TOKEN` | `http://localhost:8083`, empty | aliexpress-exchange address and token |
| `ALIEXPRESS_EXCHANGE_CONNECT_TIMEOUT`, `ALIEXPRESS_EXCHANGE_READ_TIMEOUT` | `PT3S`, `PT20S` | Timeouts towards aliexpress-exchange |
| `ALIEXPRESS_ORDER_CACHE_TTL` | `PT5M` | How long a stored order status or tracking answer is served without asking AliExpress again |
| `ADDRESS_CACHE_ENABLED`, `ADDRESS_CACHE_BASE_URL` | `false`, `http://localhost:8080` | Polish address cache service (not part of this repository). Disabled: addresses go to AliExpress as entered |
| `ADDRESS_CACHE_FAIL_ON_UNAVAILABLE`, `ADDRESS_CACHE_MIN_CONFIDENCE` | `true`, `0.92` | Behaviour when the cache is down; confidence that accepts an address without further checks |
| `ADDRESS_FALLBACK_BASE_URL` (Java `@Value`) | `https://nominatim.openstreetmap.org` | Second address source used by the address check |
| `SUPABASE_PRODUCTS_ENABLED`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `false`, empty, empty | Optional product catalog in Supabase; the panel does not use it |
| `STRIPE_WEBHOOK_SECRET`, `STRIPE_WEBHOOK_TOLERANCE`, `STRIPE_WEBHOOK_FULFILLMENT_ENABLED` | empty, `PT5M`, `false` | Optional Stripe webhook at `/bff/stripe/webhook` (`docs/stripe-bff.adoc`); the panel handles Stripe itself |
| `STRIPE_FULFILLMENT_SYNC_ENABLED`, `STRIPE_FULFILLMENT_SYNC_DELAY` | `false`, `PT1M` | Background status sync for webhook-started orders |
| `SPRINGDOC_API_DOCS_ENABLED`, `SPRINGDOC_SWAGGER_UI_ENABLED` | `false` | OpenAPI and Swagger UI |

Supabase access tokens can be accepted with `APP_SECURITY_SUPABASE_AUTH_ENABLED`, `APP_SECURITY_SUPABASE_AUTH_URL`
and `APP_SECURITY_SUPABASE_AUTH_PUBLISHABLE_KEY` (Spring relaxed binding of `app.security.supabase-auth.*`; not in
`application.yaml`).

### aliexpress-exchange

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | `prod` (Dockerfile and `spring.profiles.default`) | `prod`: PostgreSQL and the real API; `sandbox`: H2 and simulated orders |
| `DB_URL`, `DB_USERNAME`, `DB_PASSWORD` | none (required in `prod`) | PostgreSQL |
| `ALIEXPRESS_EXCHANGE_SERVICE_TOKEN` | empty | Accepted bearer token |
| `ALIEXPRESS_API_BASE_URL` | `https://api-sg.aliexpress.com/sync` | API gateway |
| `ALIEXPRESS_APP_KEY`, `ALIEXPRESS_APP_SECRET` | empty | App credentials |
| `ALIEXPRESS_ACCESS_TOKEN`, `ALIEXPRESS_REFRESH_TOKEN` | empty | Initial token when the token table is empty |
| `ALIEXPRESS_ACCESS_TOKEN_EXPIRES_IN`, `ALIEXPRESS_REFRESH_TOKEN_EXPIRES_IN` | `86400`, `172800` | Lifetime of the seeded tokens in seconds |
| `ALIEXPRESS_OAUTH_AUTHORIZE_URL` | `https://api-sg.aliexpress.com/oauth/authorize` | Consent page |
| `ALIEXPRESS_OAUTH_CALLBACK_URL` | `http://localhost:8080/api/aliexpress/oauth/callback` | Redirect URI registered in the app console |
| `ALIEXPRESS_OAUTH_DEFAULT_STATE` | `ai-dropshipping` | Default OAuth `state` value |
| `ALIEXPRESS_RATE_LIMIT_ENABLED`, `ALIEXPRESS_RATE_LIMIT_CAPACITY`, `ALIEXPRESS_RATE_LIMIT_REFILL_TOKENS`, `ALIEXPRESS_RATE_LIMIT_REFILL_PERIOD`, `ALIEXPRESS_RATE_LIMIT_MAX_WAIT` | `true`, `2`, `2`, `PT1S`, `PT3S` | Local token bucket in front of the API |
| `ALIEXPRESS_TRY_TO_PAY_ENABLED`, `ALIEXPRESS_PAY_CURRENCY` | `false`, `USD` | Ask AliExpress to pay the order on creation |
| `SUPABASE_PRODUCTS_ENABLED`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | `false`, empty, empty | Optional product validation against Supabase |

### meta-ads-exchange

Connections and security:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | `prod` in the Dockerfile | `prod` requires `META_TOKEN_ENCRYPTION_KEY` and `APP_STORAGE_*`; `test` seeds a sandbox account row and enables writes |
| `SPRING_DATASOURCE_URL`, `SPRING_DATASOURCE_USERNAME`, `SPRING_DATASOURCE_PASSWORD` | `localhost:5432/meta-ads`, `meta-ads`, `meta-ads` | PostgreSQL (Spring standard variables; the YAML has fixed local values) |
| `RABBITMQ_HOST`, `RABBITMQ_PORT`, `RABBITMQ_USERNAME`, `RABBITMQ_PASSWORD` | `localhost`, `5672`, `meta-ads`, `meta-ads` | RabbitMQ |
| `RABBITMQ_PUBLISHER_CONFIRM_TYPE`, `RABBITMQ_PUBLISHER_RETURNS`, `RABBITMQ_TEMPLATE_MANDATORY`, `RABBITMQ_DEFAULT_REQUEUE_REJECTED` | `correlated`, `true`, `true`, `false` | Publisher confirms and returns |
| `RABBITMQ_LISTENER_RETRY_ENABLED`, `RABBITMQ_LISTENER_RETRY_MAX_ATTEMPTS`, `RABBITMQ_LISTENER_RETRY_INITIAL_INTERVAL`, `RABBITMQ_LISTENER_RETRY_MULTIPLIER`, `RABBITMQ_LISTENER_RETRY_MAX_INTERVAL` | `true`, `3`, `1000ms`, `2.0`, `10000ms` | Consumer retry |
| `APP_RABBITMQ_EXCHANGE`, `APP_RABBITMQ_DEAD_LETTER_EXCHANGE`, `APP_RABBITMQ_CAMPAIGN_LAUNCH_QUEUE`, `APP_RABBITMQ_CAMPAIGN_LAUNCH_ROUTING_KEY`, `APP_RABBITMQ_CAMPAIGN_LAUNCH_DLQ`, `APP_RABBITMQ_CAMPAIGN_LAUNCH_DLK`, `APP_RABBITMQ_FULL_LAUNCH_QUEUE`, `APP_RABBITMQ_FULL_LAUNCH_ROUTING_KEY`, `APP_RABBITMQ_FULL_LAUNCH_DLQ`, `APP_RABBITMQ_FULL_LAUNCH_DLK`, `APP_RABBITMQ_META_ADS_COMMAND_QUEUE`, `APP_RABBITMQ_META_ADS_COMMAND_ROUTING_KEY`, `APP_RABBITMQ_META_ADS_COMMAND_DLQ`, `APP_RABBITMQ_META_ADS_COMMAND_DLK`, `APP_RABBITMQ_PUBLISHER_CONFIRM_TIMEOUT` | `meta.ads.*` names, `PT5S` | Exchange, queue and routing-key names |
| `OUTBOX_ROUTER_DELAY_MS` | `5000` | Outbox polling interval |
| `KEYCLOAK_ISSUER_URI` | `http://localhost:8081/realms/meta-ads` | JWT issuer for non-mock tokens |
| `APP_SECURITY_ENABLED`, `APP_SECURITY_USER_ID_CLAIM` | `true`, `sub` | Security switch and owner claim |
| `APP_SECURITY_MOCK_TOKEN_ENABLED`, `APP_SECURITY_MOCK_TOKEN_TOKEN`, `APP_SECURITY_MOCK_TOKEN_USER_ID` | not set | Service-token mode (relaxed binding of `app.security.mock-token.*`) |
| `META_TOKEN_ENCRYPTION_KEY` | a public development key in the base profile, none in `prod` | AES-GCM key for stored Meta tokens. Never run with the base-profile default |
| `APP_STORAGE_ENDPOINT`, `APP_STORAGE_ACCESS_KEY`, `APP_STORAGE_SECRET_KEY`, `APP_STORAGE_BUCKET`, `APP_STORAGE_TEMP_DIRECTORY` | `http://localhost:9000`, `meta-ads`, `meta-ads-secret`, `meta-creatives`, `./build/tmp/meta-assets` | S3-compatible bucket and temp directory for creative uploads |
| `APP_CREATIVE_SOURCE_URL` | empty | Panel creative source (`app.creative-source.url`); when empty it is derived from `META_QUALITY_SOURCE_URL` |
| `META_QUALITY_SOURCE_URL`, `META_QUALITY_SOURCE_KEY` | empty | Quality/finance report source (not provided by this repository; `/quality/refresh` fails without it) and the root key of the creative source credential |
| `SUPABASE_PRODUCTS_ENABLED`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PRODUCT_URL_TEMPLATE` | `false`, empty, empty, `https://example.com/products/{productId}` | Optional catalog products from Supabase |
| `APP_ALERTS_SLACK_ENABLED`, `APP_ALERTS_SLACK_WEBHOOK_URL`, `APP_ALERTS_TELEGRAM_ENABLED`, `APP_ALERTS_TELEGRAM_BOT_TOKEN`, `APP_ALERTS_TELEGRAM_CHAT_ID` | disabled | Optional alerts |
| `MANAGEMENT_TRACING_ENABLED`, `MANAGEMENT_TRACING_SAMPLING_PROBABILITY`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | `true`, `1.0`, `http://localhost:4318/v1/traces` | OpenTelemetry export |
| `APP_VERSION` | `local` | Reported in `/actuator/info` |
| `LIQUIBASE_CONTEXTS`, `LIQUIBASE_DROP_FIRST` | `app` (`app,test` and `true` in the test profile) | Migration contexts |
| `SPRINGDOC_API_DOCS_ENABLED`, `SPRINGDOC_SWAGGER_UI_ENABLED` | `false` | OpenAPI and Swagger UI |

Meta API:

| Variable | Default | Meaning |
| --- | --- | --- |
| `META_APP_ID`, `META_APP_SECRET` | empty | Meta app |
| `META_API_VERSION`, `META_API_ENDPOINT_BASE`, `META_VIDEO_API_ENDPOINT_BASE`, `META_GRAPH_API_BASE_URL` | `v25.0`, `https://graph.facebook.com`, `https://graph-video.facebook.com`, `https://graph.facebook.com/v25.0` | Endpoints |
| `META_API_WRITE_ENABLED` | `false` | Allow creating and changing objects in Meta |
| `META_APP_SECRET_PROOF_ENABLED` | `true` | Send `appsecret_proof` (needs `META_APP_SECRET`) |
| `META_API_DEBUG`, `META_API_CRASH_REPORT_ENABLED` | `false` | SDK debug output and crash reports |
| `META_RATE_LIMIT_ENABLED`, `META_RATE_LIMIT_PERMITS_PER_MINUTE`, `META_RATE_LIMIT_BURST`, `META_RATE_LIMIT_COOLDOWN` | `true`, `30`, `10`, `PT30M` | Local limiter and pause after a Meta throttling answer |
| `META_ADS_COMMAND_PROCESSING_TIMEOUT`, `META_ADS_COMMAND_RECOVERY_DELAY_MS` | `PT15M`, `60000` | Stuck command recovery |
| `META_CAMPAIGN_REFRESH_ENABLED`, `META_CAMPAIGN_REFRESH_DELAY_MS` | `true`, `60000` | Periodic campaign read-model refresh |
| `META_ACCOUNT_HEALTH_CHECK_ENABLED`, `META_ACCOUNT_HEALTH_CHECK_DELAY_MS` | `true`, `300000` | Periodic token and account check |
| `META_WEBHOOK_VERIFY_TOKEN` | empty | Verify token for `GET /api/meta/webhooks` |
| `META_FULL_LAUNCH_RETRY_ENABLED`, `META_FULL_LAUNCH_RETRY_DELAY_MS`, `META_FULL_LAUNCH_RETRY_BATCH_SIZE`, `META_FULL_LAUNCH_RETRY_MAX_ATTEMPTS`, `META_FULL_LAUNCH_RETRY_INITIAL_DELAY`, `META_FULL_LAUNCH_RETRY_MAX_DELAY` | `true`, `60000`, `25`, `3`, `PT1M`, `PT15M` | Retry of failed full launches |
| `META_CONVERSIONS_RETRY_ENABLED`, `META_CONVERSIONS_RETRY_DELAY_MS`, `META_CONVERSIONS_RETRY_BATCH_SIZE`, `META_CONVERSIONS_RETRY_MAX_ATTEMPTS`, `META_CONVERSIONS_RETRY_INITIAL_DELAY`, `META_CONVERSIONS_RETRY_MAX_DELAY` | `true`, `60000`, `50`, `3`, `PT1M`, `PT15M` | Retry of Conversions API events |
| `META_WEBHOOK_PROCESSING_ENABLED`, `META_WEBHOOK_PROCESSING_DELAY_MS`, `META_WEBHOOK_PROCESSING_BATCH_SIZE`, `META_WEBHOOK_PROCESSING_MAX_ATTEMPTS`, `META_WEBHOOK_PROCESSING_INITIAL_DELAY`, `META_WEBHOOK_PROCESSING_MAX_DELAY` | `true`, `60000`, `50`, `3`, `PT1M`, `PT15M` | Processing of received webhooks |
| `META_AUDIENCE_SYNC_ENABLED`, `META_AUDIENCE_SYNC_DELAY_MS`, `META_AUDIENCE_SYNC_BATCH_SIZE`, `META_AUDIENCE_SYNC_STALE_AFTER` | `true`, `300000`, `50`, `PT6H` | Audience status sync |
| `META_CATALOG_SYNC_ENABLED`, `META_CATALOG_SYNC_DELAY_MS`, `META_CATALOG_SYNC_BATCH_SIZE`, `META_CATALOG_SYNC_STALE_AFTER` | `true`, `300000`, `25`, `PT6H` | Catalog sync |
| `META_FEED_UPLOAD_POLLING_ENABLED`, `META_FEED_UPLOAD_POLLING_DELAY_MS`, `META_FEED_UPLOAD_POLLING_BATCH_SIZE`, `META_FEED_UPLOAD_POLLING_STALE_AFTER` | `true`, `300000`, `25`, `PT1H` | Product feed upload polling |

The `prod` profile uses lower limiter defaults (`20` per minute, burst `5`). Further tuning without an entry in the YAML
(Spring relaxed binding): `APP_META_CAMPAIGN_REFRESH_SECTION_DELAY`,
`APP_META_FULL_LAUNCH_AD_CREATE_MEDIA_READINESS_MAX_ATTEMPTS`, `APP_META_FULL_LAUNCH_AD_CREATE_MEDIA_READINESS_RETRY_DELAY`.

Test profile only (`src/test/resources/application.yml` and `application-test.yml`): `APP_TEST_SECURITY_ENABLED`,
`APP_TEST_SECURITY_USER_ID_CLAIM`, `APP_TEST_MOCK_TOKEN_ENABLED`, `APP_TEST_MOCK_BEARER_TOKEN`, `APP_TEST_MOCK_USER_ID`,
`APP_TEST_STORAGE_ENDPOINT`, `APP_TEST_STORAGE_ACCESS_KEY`, `APP_TEST_STORAGE_SECRET_KEY`, `APP_TEST_STORAGE_BUCKET`,
`APP_TEST_STORAGE_TEMP_DIRECTORY`, `META_TEST_APP_ID`, `META_TEST_APP_SECRET`, `META_TEST_API_VERSION`,
`META_TEST_API_ENDPOINT_BASE`, `META_TEST_VIDEO_API_ENDPOINT_BASE`, `META_TEST_API_DEBUG`,
`META_TEST_API_CRASH_REPORT_ENABLED`, `META_TEST_API_WRITE_ENABLED`, `META_TEST_APP_SECRET_PROOF_ENABLED`,
`META_TEST_CAMPAIGN_REFRESH_ENABLED`, `META_TEST_CAMPAIGN_REFRESH_DELAY_MS`, `META_TEST_TOKEN_ENCRYPTION_KEY`,
`META_TEST_ACCOUNT_HEALTH_CHECK_ENABLED`, `META_TEST_ACCOUNT_HEALTH_CHECK_DELAY_MS`. They mirror the variables above
for the `test` profile.

## Build and tests

```bash
cd services/<service> && ./gradlew test        # JDK 25; Testcontainers tests need Docker
cd services/<service> && ./gradlew bootJar
```

`.github/workflows/services.yml` does this for each service. `aliexpress-exchange` builds in CI
only when the `ALIEXPRESS_SDK_URL` secret points to a copy of the SDK jar.

## Third-party code fetched at build time

- `com.facebook.business.sdk:facebook-java-business-sdk` (meta-ads-exchange) is published under Meta's platform
  license, which allows use in connection with Meta's APIs; it is not an OSI license.
- AliExpress Open Platform SDK (aliexpress-exchange): not in the repository, see `aliexpress-exchange/libs/README.md`.
- Liquibase 5.0.3, the version managed by Spring Boot 4.1.0, is published under FSL-1.1-ALv2 (Functional Source
  License, converting to Apache 2.0 after two years), not under Apache 2.0 like Liquibase 4.x.
- The rest comes from Maven Central under Apache 2.0, MIT, BSD, EPL or MPL licenses (Spring Boot, MapStruct, Lombok,
  Bucket4j, TwelveMonkeys ImageIO, MinIO client, Testcontainers, H2, PostgreSQL JDBC).
