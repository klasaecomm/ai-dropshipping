import { afterEach, expect, it, vi } from "vitest";
import { DEFAULT_ADSET_BUDGET, NO_BRAND_PAGE, adSetPlan, brandPageError, landingUrl, launchPayload, launchRequestId, marketTag } from "./meta-launch";
import { marketProfile } from "./markets";
import { creativeSource, creativeSourceKey } from "./meta-creative-source";
import { checkoutTrace } from "./store-runtime";
import type { CreativeDna } from "./meta-naming";

afterEach(() => { vi.unstubAllEnvs(); });
const PRODUCT = "5d2a7c10-1111-4aaa-8bbb-000000000001";
const creative = (n: number, media: "image" | "video", headline = "", primaryText = "") =>
  ({ assetId: `a0000000-0000-4000-8000-00000000000${n}`, source: "own" as const, label: `W${n}`, media, sha256: "f".repeat(64), headline, primaryText, url: "" });

it("keeps Meta URL macros literal in the ad link and drops the store's own query", () => {
  expect(landingUrl("https://packdryer.example/?ref=x#top")).toBe("https://packdryer.example/?utm_source=meta&utm_medium=paid&utm_campaign={{campaign.id}}&utm_term={{adset.id}}&utm_content={{ad.id}}");
});

const dna = (kreacja: string, format: string, styl = "BRAK"): CreativeDna => ({ kreacja, test: "NOWA", format, kat: "BRAK", styl, swiadomosc: "BRAK", model: "BRAK", data: "2026-10-11" });
it("builds a paused PL sales campaign: a video ad set and an image ad set with own budgets, an ad per creative from the panel library", () => {
  // DNA kreacji (meta-naming.ts): nazwa reklamy mówi, jaka to kreacja; kreacja bez wpisu dostaje numer pozycji i BRAK.
  const p = launchPayload({ productId: PRODUCT, brand: "PackDryer", liveUrl: "https://packdryer.example/", pixelId: "123456", pageId: "1000000000000102", budgets: { video: 7000 }, idempotencyKey: "ai-launch:x", day: "2026-10-12",
    creatives: [creative(1, "image", "Suche buty", "W 2 godziny"), creative(2, "video"), creative(3, "image")],
    dna: new Map([[creative(1, "image").assetId, dna("W1", "ZDJ-4X5", "POSTER")], [creative(2, "video").assetId, dna("W2", "UGC-9X16")]]) });
  // Domyślnie wstrzymana: publish=false, exchange tworzy wszystko jako PAUSED; true tylko po „Uruchom od razu”.
  expect(p).toMatchObject({ name: "PACKDRYER_PL_SPRZEDAZ_2026-10-12", productId: PRODUCT, preset: "SALES", publish: false, idempotencyKey: "ai-launch:x", brandId: null });
  expect(launchPayload({ productId: PRODUCT, brand: "PackDryer", liveUrl: "https://packdryer.example/", pixelId: "123456", pageId: "1000000000000102", idempotencyKey: "ai-launch:y", creatives: [creative(1, "image")], activate: true }).publish).toBe(true);
  // Wszystkie reklamy ze Strony marki produktu, nie ze Strony konta reklamowego.
  expect(p.pageId).toBe("1000000000000102");
  const set = { billingEvent: "IMPRESSIONS", optimizationGoal: "OFFSITE_CONVERSIONS", targetingJson: '{"geo_locations":{"countries":["PL"]}}', promotedObjectJson: '{"pixel_id":"123456","custom_event_type":"PURCHASE"}' };
  // Wideo i zdjęcia osobno; brak budżetu zestawu = domyślne 50 zł.
  expect(p.adSets).toEqual([{ name: "PACKDRYER_PL_WIDEO", dailyBudget: 7000, ...set }, { name: "PACKDRYER_PL_ZDJECIA", dailyBudget: DEFAULT_ADSET_BUDGET, ...set }]);
  expect(DEFAULT_ADSET_BUDGET).toBe(5000);
  const names = ["PACKDRYER_PL_W1_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-11", "PACKDRYER_PL_W2_NOWA_UGC-9X16_BRAK_BRAK_BRAK_BRAK_2026-10-11", "PACKDRYER_PL_R3_NOWA_ZDJ_BRAK_BRAK_BRAK_BRAK_0000-00-00"];
  expect(p.creatives.map((c) => [c.name, c.format, c.cta, "headline" in c])).toEqual([[names[0], "SINGLE_IMAGE", "SHOP_NOW", true], [names[1], "SINGLE_VIDEO", "SHOP_NOW", false], [names[2], "SINGLE_IMAGE", "SHOP_NOW", false]]);
  // Klucze libraryAssets dokładnie równe assetId kreacji (wymóg exchange), plik spod /api/assets.
  expect(Object.keys(p.libraryAssets)).toEqual(p.creatives.map((c) => c.assetId));
  expect(p.libraryAssets[creative(1, "image").assetId]).toEqual({ renderUrl: `/api/assets/${creative(1, "image").assetId}`, checksum: "f".repeat(64) });
  expect(p.ads.map((a) => [a.name, a.adSetName])).toEqual([[names[0], "PACKDRYER_PL_ZDJECIA"], [names[1], "PACKDRYER_PL_WIDEO"], [names[2], "PACKDRYER_PL_ZDJECIA"]]);
  // Pola: tylko wielkie litery ASCII, cyfry i „-”, rozdzielone „_”.
  for (const n of [p.name, ...p.adSets.map((s) => s.name), ...names]) expect(n).toMatch(/^[A-Z0-9-]+(_[A-Z0-9-]+)*$/);
  // Stare pola, które BFF przerabia na kampanię ruchu, nie trafiają do zlecenia.
  expect(JSON.stringify(p)).not.toMatch(/"country"|sourceCreativeId|campaignStatus/);
});

// Osobna kampania na każdy kraj — rynek w nazwie, kraj z profilu, link do wersji sklepu w języku kraju.
it("names and targets a campaign per country: DE, and BE/CH with the language in the tag but no guessed Meta locales", () => {
  const de = marketProfile("de-DE")!, frBe = marketProfile("fr-BE")!, deCh = marketProfile("de-CH")!;
  expect([marketTag(de), marketTag(frBe), marketTag(marketProfile("nl-BE")!), marketTag(deCh), marketTag(marketProfile("pl-PL")!)]).toEqual(["DE", "BE-FR", "BE-NL", "CH-DE", "PL"]);
  const p = launchPayload({ productId: PRODUCT, brand: "PackDryer", liveUrl: "https://packdryer.example/de-de/", pixelId: "123456", pageId: "1000000000000102", idempotencyKey: "ai-launch:de", day: "2026-10-30",
    countries: de.meta_countries, tag: marketTag(de), creatives: [creative(1, "video"), creative(2, "image")] });
  expect(p.name).toBe("PACKDRYER_DE_SPRZEDAZ_2026-10-30");
  expect(p.adSets.map((s) => [s.name, JSON.parse(s.targetingJson)])).toEqual([["PACKDRYER_DE_WIDEO", { geo_locations: { countries: ["DE"] } }], ["PACKDRYER_DE_ZDJECIA", { geo_locations: { countries: ["DE"] } }]]);
  expect(p.creatives.map((c) => [c.name.split("_").slice(0, 3).join("_"), c.landingUrl.split("?")[0]])).toEqual([["PACKDRYER_DE_R1", "https://packdryer.example/de-de/"], ["PACKDRYER_DE_R2", "https://packdryer.example/de-de/"]]);
  const be = launchPayload({ productId: PRODUCT, brand: "PackDryer", liveUrl: "https://packdryer.example/fr-be/", pixelId: "1", pageId: "1000000000000102", idempotencyKey: "k", day: "2026-10-30",
    countries: frBe.meta_countries, tag: marketTag(frBe), creatives: [creative(1, "image")] });
  expect(be.name).toBe("PACKDRYER_BE-FR_SPRZEDAZ_2026-10-30");
  // Bez locales: exchange nie wyszukuje identyfikatorów języków Meta, więc drugi język kraju blokuje serwer (languageConflict).
  expect(JSON.parse(be.adSets[0].targetingJson)).toEqual({ geo_locations: { countries: ["BE"] } });
  // request_id kraju jest stały dla pakietu i rynku, inny dla innego kraju — ponowione kliknięcie = te same zlecenia w exchange.
  const group = "5d2a7c10-1111-4aaa-8bbb-0000000000aa";
  expect(launchRequestId(group, "de-DE")).toBe(launchRequestId(group, "de-DE"));
  expect(launchRequestId(group, "de-DE")).not.toBe(launchRequestId(group, "fr-BE"));
  expect(launchRequestId(group, "de-DE")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

it("gives only one ad set when every chosen creative has the same type", () => {
  const p = launchPayload({ productId: PRODUCT, brand: "B", liveUrl: "https://b.pl/", pixelId: "1", pageId: "1000000000000103", idempotencyKey: "k", creatives: [creative(1, "video"), creative(2, "video")] });
  expect(p.adSets.map((s) => [s.name, s.dailyBudget])).toEqual([["B_PL_WIDEO", 5000]]);
  expect(adSetPlan([creative(1, "image")], { image: 900, video: 1200 })).toEqual([{ media: "image", dailyBudget: 900 }]);
});

// Bez Strony marki zlecenie w ogóle nie powstaje.
it("never builds a campaign without the product's brand page and explains a page Meta does not expose", () => {
  const base = { productId: PRODUCT, brand: "B", liveUrl: "https://b.pl/", pixelId: "1", idempotencyKey: "k", creatives: [creative(1, "image")] };
  for (const pageId of ["", "strona", "123", "1000000000000100 "]) expect(() => launchPayload({ ...base, pageId })).toThrow(NO_BRAND_PAGE);
  // Dostęp do Strony przygotowuje system (POST page-access) — bez instrukcji ręcznego przypisywania użytkownika systemowego.
  const absent = brandPageError("PAGE_NOT_PROMOTABLE: Meta nie udostępnia wybranej strony", { name: "wandrell" });
  expect(absent).toMatch(/^Strona marki „wandrell” nie ma jeszcze potwierdzonego dostępu do reklam\. System przygotowuje dostęp automatycznie.*\(PAGE_NOT_PROMOTABLE: Meta nie udostępnia wybranej strony\)$/);
  expect(absent).not.toContain("użytkownikowi systemowemu");
  expect(brandPageError("Serwer Meta: HTTP 500", { name: "wandrell" })).toBe("Serwer Meta: HTTP 500");
});

it("serves exchange only with the shared HMAC key and a strict request", async () => {
  const post = (body: unknown, key?: string) => creativeSource(new Request("http://app/api/meta/creative-source", { method: "POST", body: JSON.stringify(body),
    headers: key ? { "x-creative-source-key": key } : {} }));
  expect((await post({})).status).toBe(503);
  vi.stubEnv("META_CREATIVE_SOURCE_KEY", "s".repeat(40));
  expect((await post({}, "zly")).status).toBe(401);
  const key = creativeSourceKey("s".repeat(40));
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  expect((await post({ version: 1, action: "describe", productId: PRODUCT, creativeId: PRODUCT, expectedRenderUrl: "/x", extra: 1 }, key)).status).toBe(400);
  expect((await post({ version: 2, action: "describe", productId: PRODUCT, creativeId: PRODUCT, expectedRenderUrl: "/x" }, key)).status).toBe(400);
  expect((await creativeSource(new Request("http://app/api/meta/creative-source"))).status).toBe(405);
});

it("records where the buyer came from at checkout: ad UTM, fbclid, page, IP and browser", () => {
  const trace = checkoutTrace(new Request("https://shops.test/d/packdryer.example/checkout", { method: "POST", headers: {
    referer: "https://packdryer.example/?utm_source=meta&utm_medium=paid&utm_campaign=120211001&utm_content=120211201&fbclid=IwAR1&x=1",
    "cf-connecting-ip": "83.1.2.3", "x-forwarded-for": "198.51.100.1", "user-agent": "Safari/17" } }));
  expect(trace).toEqual({ strona: "https://packdryer.example/?utm_source=meta&utm_medium=paid&utm_campaign=120211001&utm_content=120211201&fbclid=IwAR1&x=1",
    utm_source: "meta", utm_medium: "paid", utm_campaign: "120211001", utm_content: "120211201", fbclid: "IwAR1", klient_ip: "83.1.2.3", klient_ua: "Safari/17" });
  // Te same nagłówki dają te same metadane (odcisk idempotencji checkoutu się nie zmienia).
  expect(checkoutTrace(new Request("https://shops.test/x", { headers: { "x-forwarded-for": "5.6.7.8, 198.51.100.1" } }))).toEqual({ klient_ip: "5.6.7.8" });
});

it("takes the ad UTM the page remembered when the browser sends no Referer query, but never overrides the Referer", () => {
  const req = (referer?: string) => new Request("https://shops.test/d/kardelo.example/checkout", { method: "POST", headers: referer ? { referer } : {} });
  expect(checkoutTrace(req(), { utm_term: "120000000101", utm_campaign: "120000000001", fbclid: "IwAR9", evil: "x", utm_source: 7, utm_content: "a\u0001b" }))
    .toEqual({ utm_term: "120000000101", utm_campaign: "120000000001", fbclid: "IwAR9" });
  expect(checkoutTrace(req("https://kardelo.example/?utm_term=111111"), { utm_term: "222222", utm_campaign: "333333" }))
    .toEqual({ strona: "https://kardelo.example/?utm_term=111111", utm_term: "111111", utm_campaign: "333333" });
  expect(checkoutTrace(req(), ["x"])).toEqual({});
});

