# AI Dropshipping

A panel that takes one product from discovery to a running store and ad campaign. An AI agent does each stage; a person
approves the domain purchase, the price, publication and the campaign start.

This repository is the public copy of a system we run in production: the production code, with comments, tests and
examples cleaned of company and customer data, no credentials and no internal infrastructure. The private agent fleet is
replaced by a small local runtime (`runtime/`), so it runs on your own API keys.

[Polska wersja](README.pl.md)

## Demo

[![Walkthrough of the production system](docs/media/demo-poster.jpg)](docs/media/ai-dropshipping-demo.mp4)

[docs/media/ai-dropshipping-demo.mp4](docs/media/ai-dropshipping-demo.mp4) (1:45, no audio) is a recording of the production
panel: one product followed through the stages, from the competitor's ad to the published store and the prepared campaign.
Nothing was started during the recording; it shows work the agents had already done. Other products, costs, seller details
and the competitor's material are hidden; masked text appears as dots. The interface is in Polish, the captions are in
English.

## What it does

| Stage | What happens | Result in the panel |
|---|---|---|
| Search | An agent looks for products that competitors are actively advertising | Catalogue of product leads |
| Competitor ads | Collects the competitor's ads and analyses sampled video frames | Ads with the advertiser and its store |
| Competitor store | Downloads the competitor's product page and images | Rendered preview, product pictures |
| Supplier | Finds the same product on AliExpress, compares offers, price and delivery | Selected offer with variants and media |
| Research | Works out the customer, pains, desires, objections | Key facts, research report, customer avatar |
| Brand | Proposes a name, palette, typefaces and logos, checks that a .com domain is free | Brand with logo variants |
| Ad creatives | Generates images and videos, recreates the competitor ads a person picked for the new brand | Creatives to review |
| Store | Builds a store from a template and translates it for other markets; a second agent reviews it, in production including a test purchase | Store versions with previews |
| Launch | An agent proposes domains and the server registers the one a person approves; the store is published after a person clicks publish; Meta campaigns are prepared paused. In production a browser agent also creates the brand's Facebook Page | Live store, campaign waiting to be started |
| Sales | The server takes payments (Stripe), orders from the supplier, tracks parcels, handles cancellations and refunds | Orders, finances, items that need a person |

A product can run through the stages on autopilot. It waits for a person on: problems with the supplier offer, which
competitor ads to copy, domain, price and shipping, merchant details, and which creatives go into the campaign. It
finishes with two buttons left for a person: publish the store and start the campaign.

After launch, with the commerce workers on (`COMMERCE_WORKERS=on`) and the Meta service connected, rules pause an ad set
that has spent the product's price without a sale, or three times the price while below break-even, and keep store prices
above a margin floor.

## How it is built

```
browser ── panel (Node 22, React, PostgreSQL) ── agent runtime ── Claude / GPT / image models
                │                                     │
                │◄──── MCP tools (per-stage token) ───┘
                │
                ├── AliExpress and Meta services (services/, optional)
                └── Stripe, Resend, Cloudflare, ElevenLabs, S3 (optional)
```

- **Panel** (`server.ts`, `backend/`, `frontend/`, `shared/`): one Node process serving the API, the React app and the
  generated stores. State is in PostgreSQL; generated files are on disk, optionally mirrored to S3.
- **Agent runtime** (`runtime/`): the panel never calls a model directly. It sends sessions, quick queries and image
  requests to a runtime over HTTP (`/v1`). An agent works in its own directory and reaches the panel back through MCP tools,
  with a token the panel signs for that one stage. The runtime in this repository runs agents with the Claude Agent SDK and
  Codex on one machine; in production the same contract is served by a fleet of machines.
- **Paid calls are accounted for**: every paid operation is reserved before it runs and recorded with its request key, so a
  restart resumes from stored answers instead of paying twice. An operation with an unknown outcome is not retried
  automatically.
- **Integrations** (`services/`): three Spring Boot services for the AliExpress and Meta Marketing APIs. Optional; without
  them supplier search and campaigns are unavailable.

Where to start reading: `backend/workflow.ts` (stages and the ledger of paid calls), `backend/product-autopilot.ts`,
`backend/stage-mcp.ts` (tools an agent gets), `backend/srodowisko.ts` (runtime client), `backend/store-runtime.ts` and
`backend/store-launch.ts` (store build, domain, publication), `backend/meta-autostop.ts`, and `runtime/src/`.

More detail: [runtime/README.md](runtime/README.md), [services/README.md](services/README.md),
[docs/store-launch.md](docs/store-launch.md), [docs/store-builder.md](docs/store-builder.md) (in Polish),
[BACKEND-CONTRACT.md](BACKEND-CONTRACT.md) (working notes on the HTTP API).

## Run it

Requirements: Docker with Compose 2.24 or newer. The panel image includes Chromium and ffmpeg, so the first build takes a
few minutes. An Anthropic API key is needed only for the AI stages.

```bash
git clone https://github.com/klasaecomm/ai-dropshipping.git
cd ai-dropshipping
scripts/init-env.sh                # creates .env with generated secrets and prints the panel password
# optional: put ANTHROPIC_API_KEY (and OPENAI_API_KEY) into .env
docker compose up -d --build
```

Open <http://localhost:8080> and log in with the printed password. The address must match `APP_ORIGIN` in `.env`; writes
from another origin are rejected. If you change `PANEL_PORT`, change `APP_ORIGIN` too.

The panel is empty after the first start. Load the demo data: one invented product with five finished stages (competitor
ads, competitor store, supplier, research, brand).

```bash
docker compose exec panel node demo/seed.mjs            # add
docker compose exec panel node demo/seed.mjs --reset    # remove
```

![The demo product in the panel, brand tab](docs/media/demo-data.jpg)

The demo product is also the place to try the AI stages with only an Anthropic key. A product you add yourself has to
get a supplier first, and that needs the AliExpress service (`services/`), so without it the later stages stay locked.
On the demo product the supplier is already there: with the runtime running you can, for example, open the brand tab and
ask for new names. That is a real agent run (a few minutes, billed to your key); its result replaces the demo brand.

Without Docker (bun, Node 22 and your own PostgreSQL): [docs/running-without-docker.md](docs/running-without-docker.md).

Agents run without permission prompts and can execute any command. In Docker that is inside the runtime container; without
Docker it is your machine and your user. Read the security section of [runtime/README.md](runtime/README.md) before giving
the runtime keys you care about.

## What works with which keys

| You have | Works |
|---|---|
| No keys | Panel, login, demo data, every screen. Starting an AI stage fails. |
| `ANTHROPIC_API_KEY` | Agent runs on the demo product, for example proposing new brand names. Most stages ask for a GPT model; `RUNTIME_GPT_FALLBACK=claude` (the default in `.env.example`) runs them on Claude. A product you add yourself stops at the supplier stage. |
| + `OPENAI_API_KEY` | Brand logos and ad images. The panel asks for the model names of our production gateway; map them to models your account has with `RUNTIME_MODEL_MAP`. |
| + `GETHOOKD_AI_TOKEN` | Product search and competitor ad lookup from the ad library. |
| + `services/` with AliExpress and Meta credentials | Supplier search for your own products, which unlocks research, brand and the store build for them; ordering; campaigns. |
| + Stripe, Resend, Cloudflare | Checkout, order e-mails, domain check and registration. |

Every variable, what stops working without it and where to get the key: [docs/configuration.md](docs/configuration.md).

Two things to know before you start a stage. The panel shows its own short message when a stage fails; the cause the
runtime reported (a missing key, a model it cannot serve, a machine it does not have) is in the stage details and in the
runtime log. And a stage that lacks an integration can still start an agent before it finds that out, which costs a model
call or two.

## Differences from production

- **No machines with a logged-in browser.** The production fleet has machines with a desktop and logged-in accounts. What
  depends on them does not run on the local runtime: Instagram search and reels, competitor discovery for products added
  by hand, creating Facebook Pages, logging in to and paying on AliExpress, and the store review with a test purchase.
  Steps pinned to such a machine fail at once with `machine_unavailable`; a store whose review was blocked stays at
  "review is waiting for a working browser".
- **Research method and ad format library.** These prompts ship here in a much shorter form than the ones used in
  production, so research and creatives get less guidance.
- **Store templates.** A template is a public website used as a visual reference; the catalogue
  (`backend/store-template-catalog.json`) lists their addresses and the picker shows them live through the panel. The
  recordings of those sites that the building agent gets in production are not included, so it works from the live page.
- **AliExpress SDK.** `services/aliexpress-exchange` needs an SDK jar that AliExpress issues per application and that cannot
  be redistributed ([how to get it](services/aliexpress-exchange/libs/README.md)).
- **No data.** No products, stores, orders or accounts. Names in tests and examples are invented.

What has been verified, and how, is listed in [docs/verification.md](docs/verification.md).

## Tests

```bash
bun install
bun run typecheck
bun run test                                             # unit tests
TEST_DATABASE_URL=postgres://… bunx vitest run --no-file-parallelism   # with PostgreSQL
cd runtime && npm ci && npm test
```

The PostgreSQL tests need a separate empty database (they truncate tables) and take about ten minutes. The frontend tests
print a lot of happy-dom notices about iframes; they are not failures.

CI (`.github/workflows/`) runs these on a clean machine, builds both images, starts the stack with `docker compose` and
checks login, health and the demo seed. A second workflow builds and tests the Java services.

## Language

The product is built for the Polish market: the interface, the agent prompts and most code comments and identifiers are in
Polish. The documentation for running it is in English.

## License

[PolyForm Noncommercial 1.0.0](LICENSE): you may read, run and modify the code for noncommercial purposes.
