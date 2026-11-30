# Demo data

A fresh panel has no products, and a real run through the stages costs money and takes a while.
`demo/seed.mjs` writes one finished example straight into the database and the file directory, without calling any AI or
external service.

```bash
# docker compose
docker compose exec panel node demo/seed.mjs           # add or refresh
docker compose exec panel node demo/seed.mjs --reset   # remove

# without Docker (same .env as scripts/start-local.sh)
scripts/demo.sh seed
scripts/demo.sh reset
```

The panel must have started once against the database, because the panel creates the schema.

## What it contains

One invented product, **"Lampka nocna Księżyc z pilotem (dane pokazowe)"**: a moon-shaped night lamp found through a competitor
ad, matched to an AliExpress offer and turned into the brand **Senka**. Everything is fictional: the competitor brand
Lunadorm, its shop, the AliExpress offer and seller, all numbers and texts. Addresses use the reserved `.example` domain, offer
and ad IDs are made up, and all pictures are drawn by `demo/images.mjs` (flat shapes, no photos).

| Tab | Shows |
|---|---|
| Produkty (list) | The product with five finished stages and the brand logo; "next step" points at ad creatives. |
| Reklamy (competitor) | Three competitor ads with view counts, the competitor card (brand, shop). |
| Sklep (competitor) | The competitor product page as a rendered preview and three product pictures. |
| AliExpress | The selected offer: price 42,90 zł, free delivery in 9–14 days, seller rating, two variants, delivery options, three offer pictures. |
| Research | Key facts (customer, pains, desires, objections, big idea), the product anatomy card, and two documents (research report, customer avatar). |
| Marka | Approved brand: name, slogan, palette, typefaces, two logo variants; under "Szczegóły marki" positioning, tone, the research basis and two alternative directions. |

Stages after the brand (our ad creatives, our store, Facebook Page, campaign, sales) are left empty on purpose. They are
produced by video and image generation, a store-building agent and Stripe/Meta accounts, and a hand-made imitation would not
behave like the real thing. The panel shows them as the next steps, and starting one runs the real stage (it needs the runtime
and an Anthropic key, and it is billed).

Research and the anatomy card are written so the panel treats them as current for the selected offer: it neither marks the
research as outdated nor rebuilds the anatomy card with a paid call.

## How it is stored

- Fixed IDs with the prefix `de300000-0000-4000-8000-`: one search session, one product, five stage sessions
  (`ads`, `store`, `supplier`, `research`, `brand`, status `completed`, `prompt_version` `demo`), 14 files in `app_assets`
  and one `product_anatomy` card. Files go to `ASSET_DIR` under the same names the panel uses.
- Running the seed again replaces these records in one transaction; the result is identical.
- `--reset` deletes the demo product and search session together with every row that references them (including rows the
  panel created while you clicked around the demo product) and their files. Other products are not touched.

`demo/seed.test.ts` checks the demo data against the backend rules (research key, anatomy version, example domains, image
sizes); `demo/seed.integration.test.ts` runs seed, repeat and reset against a separate PostgreSQL database.
