// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreTemplatePicker } from "./components/store-template-picker";
import { loadMarkets } from "./lib/market";
// Wersje krajów sklepu: lista wersji z flagą, stanem
// i adresem; bez ręcznej „Wersji językowej” (wersje powstają same) i jedno „Opublikuj” — zgoda
// na publikację całego produktu, w kroku „Publikacja” pokazanego sklepu albo pod listą wersji.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const caps = { content: true, speech: true, store: true, mail: true, pricing: true };
const profile = (id: string, kraj: string, jezyk: string, currency: string) => ({ id, version: 1, country: id.slice(3), content_locale: id, language: id.slice(0, 2), currency, path: id.toLowerCase(), pl: { kraj, w_kraju: "", jezyk, po: "" }, capabilities: caps });
const profiles = [profile("pl-PL", "Polska", "polski", "PLN"), profile("de-DE", "Niemcy", "niemiecki", "EUR"), profile("cs-CZ", "Czechy", "czeski", "CZK"), profile("it-IT", "Włochy", "włoski", "EUR")];
const templates = [{ id: "pure-form", name: "Pure Form", poster_url: "/m.jpg", source_url: "https://m.example/", embed_url: "https://shops.example.com/szablony/m/", description: "", missing: [], coverage: "", version: "1" }];
const main = { id: "pl-1", status: "awaiting_publish", build_mode: "full", sale_stage: "sale", template_id: "pure-form", market_id: "pl-PL", can_translate: true, translation_of: null, live_url: null, candidate_url: "https://lekko.example/__review/h/", created_at: "2026-10-20T10:00:00Z" };
const de = { id: "de-1", status: "awaiting_publish", build_mode: "full", sale_stage: "sale", template_id: "pure-form", market_id: "de-DE", can_translate: false, translation_of: "pl-1", candidate_url: "https://lekko.example/de-de/__review/h/", created_at: "2026-10-21T10:00:00Z" };
const version = (market_id: string, state: string, extra: Record<string, unknown> = {}) => ({ market_id, main: false, state, reason: null, build_id: null, url: `https://lekko.example/${market_id.toLowerCase()}/`, live: false, auto: true, ...extra });
const view = (publishable: { build_id: string; market_id: string }[]) => ({
  source: { build_id: "pl-1", market_id: "pl-PL", domain: "lekko.example" }, auto: true, countries: ["pl-PL", "de-DE", "cs-CZ", "it-IT"], waiting: null, publishable,
  versions: [{ market_id: "pl-PL", main: true, state: "awaiting_publish", reason: null, build_id: "pl-1", url: "https://lekko.example/", live: false, auto: false },
    version("de-DE", "awaiting_publish", { build_id: "de-1" }),
    version("cs-CZ", "refused", { reason: "Sprzedaż na rynek Czechy jest niemożliwa: AliExpress nie dostarcza wybranego SKU do kraju CZ.", auto: false }),
    version("it-IT", "translating", { build_id: "it-1" })],
});
const market = async (id: string) => {
  const setting = { market_id: id, market_ids: [id], revision: 7, label: id, profile: profiles.find((p) => p.id === id) };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ profiles, setting }));
  await loadMarkets();
};
beforeEach(() => { (window as any).happyDOM.settings.disableIframePageLoading = true; host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.querySelectorAll(".app-confirm").forEach((n) => n.remove()); vi.restoreAllMocks(); });
const render = async (call: any) => { await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Pompka" }]} initialProductId="p1" />); await flush(); await flush(); }); };
const baseCall = (extra: (body: any) => any = () => undefined) => vi.fn(async (body: any) => {
  const out = extra(body); if (out !== undefined) return out;
  if (body.action === "catalog") return { templates };
  if (body.action === "list") return { drafts: [], builds: [main, de] };
  if (body.action === "versions") return view([{ build_id: "de-1", market_id: "de-DE" }]);
  if (body.action === "merchant_get") return { merchant: { name: "Example Sp. z o.o." }, missing: [] };
  if (body.action === "launch_status") return { sale_stage: "sale", status: "awaiting_publish", can_publish: true, launch: { state: "ready", domain: "lekko.example", contact_email: "kontakt@lekko.example" }, quotes: [], merchant_missing: [], offer: null };
  return {};
});
const confirmYes = async () => { const dialog = document.querySelector(".app-confirm")!; const text = dialog.querySelector("p")!.textContent!; await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); await flush(); }); return text; };

it("lista wersji krajów: flaga, kraj, stan, adres i powód — bez ręcznej „Wersji językowej” i wyboru kraju", async () => {
  await market("pl-PL");
  const call = baseCall();
  await render(call);
  const section = host.querySelector(".sts-versions")!;
  const rows = [...section.querySelectorAll(".sts-version")];
  expect(rows.map((r) => r.querySelector("strong")!.textContent)).toEqual(["Polska", "Niemcy", "Czechy", "Włochy"]);
  expect(rows.map((r) => r.querySelector(".market-flag-emoji")!.textContent)).toEqual(["🇵🇱", "🇩🇪", "🇨🇿", "🇮🇹"]);
  expect(rows.map((r) => r.querySelector(".sts-state")!.textContent)).toEqual(["Czeka na publikację", "Czeka na publikację", "Odmowa", "Tłumaczy się"]);
  expect(rows[0].textContent).toContain("sklep główny · lekko.example");expect(rows[1].textContent).toContain("lekko.example/de-de");
  expect(rows[2].textContent).toContain("AliExpress nie dostarcza wybranego SKU do kraju CZ");
  expect(rows[2].querySelector(".sts-state")!.getAttribute("data-tone")).toBe("bad");
  // Wersje robi automat; odmowę wznawia „Wznów” przy kraju w „Kraje produktu” — tu ani przycisku, ani opisu, ani wyboru kraju.
  expect([...host.querySelectorAll("button")].some((b) => b.textContent?.startsWith("Wersja językowa"))).toBe(false);
  expect(section.querySelector(".filter-menu, select")).toBeNull();
  expect(section.textContent).not.toContain("tej domeny: ten sam wygląd");
  expect(call.mock.calls.some(([b]) => b.action === "translate")).toBe(false);
  // Klik w kraj pokazuje jego wersję w podglądzie.
  await act(async () => { host.querySelectorAll(".sts-version")[1].querySelector<HTMLButtonElement>("button.sts-version-name")!.click(); await flush(); });
  expect(host.querySelector(".sts-version[aria-current='true'] strong")!.textContent).toBe("Niemcy");
});

/** Atrapa odpowiedzi finału produktu (POST /api/products/:id/finale) obok ustawień rynku z `market()`. */
const finale = (result: (body: any) => unknown) => {
  const posts: any[] = [], base = (globalThis.fetch as any).getMockImplementation();
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url) === "/api/products/p1/finale") { const body = JSON.parse(String(init!.body)); posts.push(body); return Response.json({ result: result(body) }); }
    return base(url, init);
  });
  return posts;
};
const publishButtons = () => [...host.querySelectorAll("button")].filter((b) => /^Opublikuj/.test(b.textContent ?? ""));

it("jedno „Opublikuj” w kroku „Publikacja”: zgoda na cały produkt — okno mówi, co teraz, a co potem samo, bez powtórzenia „Włączam sprzedaż…”", async () => {
  await market("pl-PL");
  const posts = finale(() => ({ published: ["pl-PL", "de-DE"], waiting: [], refused: [] }));
  const call = baseCall((body) => body.action === "versions" ? view(posts.length ? [] : [{ build_id: "pl-1", market_id: "pl-PL" }, { build_id: "de-1", market_id: "de-DE" }]) : undefined);
  await render(call);
  await act(flush);
  const sale = host.querySelector(".sts-sale[aria-label='Sklep do sprzedaży']")!;
  // Jeden przycisk publikacji na całym ekranie — „Opublikuj sklep” nie ma ani obok, ani pod listą wersji.
  expect(publishButtons().map((b) => b.textContent)).toEqual(["Opublikuj"]);
  const publish = [...sale.querySelectorAll("button")].find((b) => b.textContent === "Opublikuj")!;
  expect(publish.disabled).toBe(true);
  await act(async () => { sale.querySelector<HTMLInputElement>(".sts-confirm input[type=checkbox]")!.click(); });
  await act(async () => { publish.click(); await flush(); });
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Opublikować sklep?");
  expect(dialog.querySelector("p")).toBeNull();
  expect([...dialog.querySelectorAll(".app-confirm-facts div")].map((d) => d.textContent)).toEqual(["TerazPolska, Niemcy",
    "Potem samoWłochy i kolejne wersje krajów oraz poprawki — po zaliczonym odbiorze, także kraje dodane później.", "Cofnięcie„Cofnij zgodę” — opublikowane zostają."]);
  expect(dialog.querySelector(".app-confirm-yes")!.textContent).toBe("Opublikuj");
  expect(posts).toEqual([]);
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); await flush(); });
  expect(posts).toEqual([{ action: "publish" }]);
  expect(call.mock.calls.some(([b]) => b.action === "publish_approve")).toBe(false);
  expect(sale.querySelector("[role='status']")!.textContent).toBe("Publikujemy: Polska, Niemcy.");
  expect(host.querySelector(".sts-versions")!.textContent).not.toContain("Publikujemy");
});

it("pokazany sklep po bramce publikacji (spoza gotowych wersji): to samo „Opublikuj” zatwierdza go jak dotąd i daje zgodę na produkt", async () => {
  await market("pl-PL");
  const posts = finale(() => ({ published: ["de-DE"], waiting: [], refused: [] }));
  const call = baseCall((body) => body.action === "list" ? { drafts: [], builds: [{ ...main, status: "blocked" }, de] }
    : body.action === "versions" ? view([{ build_id: "de-1", market_id: "de-DE" }]) : body.action === "publish_approve" ? { build: { id: "pl-1", status: "publishing" } } : undefined);
  await render(call);
  // Krok „Publikacja” ma „Opublikuj” (ponowienie bramki) — pod listą wersji drugiego nie ma, choć Niemcy czekają.
  expect(publishButtons().map((b) => b.textContent)).toEqual(["Opublikuj"]);
  expect(host.querySelector(".sts-versions")!.querySelectorAll("button.inline-action, .sts-actions button")).toHaveLength(0);
  const sale = host.querySelector(".sts-sale[aria-label='Sklep do sprzedaży']")!;
  await act(async () => { sale.querySelector<HTMLInputElement>(".sts-confirm input[type=checkbox]")!.click(); });
  await act(async () => { [...sale.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Opublikuj")!.click(); await flush(); });
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-facts div")!.textContent).toBe("TerazPolska, Niemcy");
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); await flush(); });
  expect(call.mock.calls.filter(([b]) => b.action === "publish_approve").map(([b]) => b)).toEqual([{ action: "publish_approve", build_id: "pl-1", product_id: "p1" }]);
  expect(posts).toEqual([{ action: "publish" }]);
  expect(sale.querySelector("[role='status']")!.textContent).toBe("Publikujemy: Polska, Niemcy.");
});

it("sklep główny live, czekają inne wersje: „Opublikuj” pod listą wersji, częściowy skutek z ponowieniem; po zgodzie — „Cofnij zgodę” zamiast przycisku", async () => {
  await market("pl-PL");
  let consent: { at: string; by: string } | null = null;
  const posts = finale((body) => { if (body.action === "publish") { consent = { at: "2026-11-04T10:00:00Z", by: "ai:authenticated-panel" }; return { published: ["it-IT"], waiting: ["de-DE"], refused: [] }; } consent = null; return null; });
  const call = baseCall((body) => body.action === "list" ? { drafts: [], builds: [{ ...main, status: "ready", live_url: "https://lekko.example/" }, de] }
    : body.action === "launch_status" ? { sale_stage: "sale", status: "ready", can_publish: false, live_url: "https://lekko.example/", launch: { state: "ready", domain: "lekko.example", contact_email: "kontakt@lekko.example" }, quotes: [], merchant_missing: [], offer: null }
    : body.action === "versions" ? { ...view([{ build_id: "de-1", market_id: "de-DE" }, { build_id: "it-1", market_id: "it-IT" }]), consent } : undefined);
  await render(call);
  expect(publishButtons().map((b) => b.textContent)).toEqual(["Opublikuj"]);
  const all = [...host.querySelector(".sts-versions")!.querySelectorAll("button")].find((b) => b.textContent === "Opublikuj")!;
  await act(async () => { all.click(); await flush(); });
  // Bez kroku „Publikacja” przed oczami okno mówi o płatnościach samo.
  expect(await confirmYes()).toBe("Włączasz sprzedaż: prawdziwe płatności Stripe i automatyczną realizację zamówień.");
  expect(host.querySelector(".sts-versions [role='status']")!.textContent).toBe("Publikujemy: Włochy. Nie udało się: Niemcy — ponowienie samo za 30 min.");
  expect(publishButtons()).toHaveLength(0);
  expect(host.querySelector(".sts-versions")!.textContent).toContain("Publikuje się samo: wersje po odbiorze.");
  const revoke = [...host.querySelectorAll<HTMLButtonElement>(".sts-versions button")].find((b) => b.textContent === "Cofnij zgodę")!;
  await act(async () => { revoke.click(); await flush(); });
  expect(await confirmYes()).toBe("Opublikowane zostają. Kolejne wersje po odbiorze poczekają na Twoje kliknięcie.");
  expect(posts).toEqual([{ action: "publish" }, { action: "publish_revoke" }]);
  expect(publishButtons().map((b) => b.textContent)).toEqual(["Opublikuj"]);
});

it("bez sklepu głównego: kraje produktu i powód, bez przycisków wersji", async () => {
  await market("pl-PL");
  await render(baseCall((body) => body.action === "list" ? { drafts: [], builds: [{ ...main, status: "building" }] }
    : body.action === "versions" ? { source: null, auto: true, countries: ["pl-PL", "de-DE"], waiting: "Wersje krajów ruszą same, gdy sklep główny przejdzie odbiór sprzedaży z kupioną domeną.", versions: [], publishable: [] } : undefined));
  const section = host.querySelector(".sts-versions")!;
  expect(section.textContent).toContain("Wersje krajów ruszą same");expect(section.textContent).toContain("🇩🇪 Niemcy");
  expect(section.querySelectorAll("button")).toHaveLength(0);
  await act(async () => root.unmount());root = createRoot(host);
  // Produkt tylko z Polską i bez sklepu głównego — bez sekcji.
  await render(baseCall((body) => body.action === "list" ? { drafts: [], builds: [{ ...main, status: "building" }] }
    : body.action === "versions" ? { source: null, auto: true, countries: ["pl-PL"], waiting: "…", versions: [], publishable: [] } : undefined));
  expect(host.querySelector(".sts-versions")).toBeNull();
});
