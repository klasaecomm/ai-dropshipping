// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ProductCatalogue } from "./App";
import { nextStepOf, sortByNextStep } from "./components/next-step";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// „Następny krok” na karcie produktu i kolejność listy.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const stage = (key: string, status: string, result?: any, session_id = `${key}-s`) => ({ key, status, result, session_id });
const ready = stage("supplier", "completed", { selected_product: { ready: true } });
const product = (id: string, stages: any[]) => ({ id, name: `Produkt ${id}`, family: "", brand_name: "Marka", landing_page: "", share_url: "", created_at: "2026-10-07T10:00:00Z", stages });
const products = [
  product("nowy", []),
  product("marka", [ready, stage("research", "completed"), stage("brand", "completed", { name: "Świdrek", logo_asset_id: "logo-1", palette: { primary: "#102C37" }, approval: { status: "pending" } })]),
  product("szuka", [stage("supplier", "running")]),
  product("blad", [ready, stage("research", "completed"), stage("brand", "completed", { approval: { status: "approved" } }), stage("own", "failed")]),
  product("dostawca", [stage("supplier", "partial")]),
  product("research", [ready]),
  product("gotowy", [ready, stage("research", "completed"), stage("brand", "completed", { approval: { status: "approved" } })]),
  { ...product("link", []), ad: { manual: true, aliexpress: { product_id: "1005006123456789", url: "https://www.aliexpress.com/item/1005006123456789.html", sku_id: null, link: "https://pl.aliexpress.com/item/1005006123456789.html" } } },
];

it("kroki: zatwierdzenie marki, wznowienie, dostawca, research; praca w toku i gotowe to nie krok", () => {
  expect(products.map(p => nextStepOf(p)?.label ?? null)).toEqual([
    "Następny krok: AliExpress", "Marka czeka na zatwierdzenie", null, "Własne kreacje: błąd", "Dostawca: nie potwierdzono oferty", "Następny krok: research", null,
    "Następny krok: dostawca z Twojego linku"]);
  expect(sortByNextStep(products).map(p => p.id)).toEqual(["blad", "marka", "dostawca", "nowy", "research", "link", "szuka", "gotowy"]);
});

it("na liście zatwierdzasz markę, szukasz dostawcy i otwierasz właściwą zakładkę bez wchodzenia w produkt", async () => {
  const host = document.createElement("div"); document.body.append(host); const root = createRoot(host);
  const transport = vi.fn(async (input: any, init?: any) => String(input).includes("/api/products") && init?.method !== "POST" ? Response.json({ products }) : Response.json({ ok: true }));
  vi.stubGlobal("fetch", transport);
  const opened = vi.fn();
  try {
    await act(async () => { root.render(<ProductCatalogue onOpen={opened} onSearch={() => {}} />); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    // Wszystkie: grupy stanów — błąd, czeka na Ciebie (także „Następny krok: …”), generuje się.
    expect([...host.querySelectorAll("h2.catalogue-group")].map(h => h.textContent)).toEqual(["Błąd 1", "Czeka na Ciebie 6", "Generuje się 1"]);
    const row = (name: string) => [...host.querySelectorAll(".product-row")].find(c => c.querySelector(".row-title")?.textContent === name)!;
    const button = (name: string, label: string) => [...row(name).querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
    const click = async (el: Element) => { await act(async () => { (el as HTMLElement).click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); }); };
    // Nasza marka ma swoją kolumnę (z logo), stan i akcja — swoje; „Otwórz” nie ma, bo cały wiersz otwiera produkt.
    expect(row("Produkt marka").querySelector('[data-col="brand"]')?.textContent).toBe("Świdrek");
    expect(row("Produkt marka").querySelector('[data-col="brand"] img')?.getAttribute("src")).toBe("/api/assets/logo-1");
    expect(row("Produkt marka").querySelector(".row-status")?.textContent).toBe("Marka czeka na zatwierdzenie");
    expect([...host.querySelectorAll(".product-row button")].some(b => b.textContent?.trim() === "Otwórz")).toBe(false);
    await click(button("Produkt marka", "Zatwierdź markę"));
    expect(row("Produkt marka").textContent).toContain("Marka zatwierdzona.");
    await click(button("Produkt nowy", "Znajdź dostawcę"));
    const posts = transport.mock.calls.filter(([, init]: any) => init?.method === "POST").map(([url, init]: any) => [String(url), JSON.parse(init.body)]);
    expect(posts[0]).toEqual(["/api/products/marka/brand/approve", { session_id: "brand-s" }]);
    expect(posts[1][0]).toBe("/api/products/nowy/stages/supplier/start");
    expect(opened).not.toHaveBeenCalled();
    // Produkt dodany z linkiem do AliExpress: dostawcą jest ta oferta — potwierdzenie bez szukania.
    await click(button("Produkt link", "Potwierdź dostawcę"));
    const linkPost = transport.mock.calls.find(([url, init]: any) => String(url) === "/api/products/link/stages/supplier/start" && init?.method === "POST") as any;
    expect(JSON.parse(linkPost[1].body)).toMatchObject({ supplier_url: "https://pl.aliexpress.com/item/1005006123456789.html" });
    expect(row("Produkt link").textContent).toContain("Sprawdzam ofertę z Twojego linku.");
    // Klik w wiersz otwiera zakładkę, o której mówi stan (AliExpress, Własne kreacje, Research).
    await click(row("Produkt dostawca").querySelector(".row-status")!);
    expect(opened).toHaveBeenLastCalledWith("dostawca", "supplier");
    await click(row("Produkt blad").querySelector(".row-status")!);
    expect(opened).toHaveBeenLastCalledWith("blad", "own");
    expect(button("Produkt blad", "Wznów")).toBeTruthy();
    expect(row("Produkt blad").querySelector(".row-status")?.getAttribute("data-status")).toBe("error");
    await click(row("Produkt research").querySelector(".row-title")!);
    expect(opened).toHaveBeenLastCalledWith("research", "research");
    // Linki i „Usuń” są w menu „⋯”.
    expect(row("Produkt blad").querySelector(".more-menu summary")?.getAttribute("aria-label")).toBe("Więcej akcji: Produkt blad");
    expect([...row("Produkt blad").querySelectorAll(".more-menu-pop button")].map(b => b.textContent?.trim())).toEqual(["Usuń"]);
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("reklamy bez marki konkurencji: zamiast „Wznów” (które skończy się tym samym) — wpisz markę w zakładce", () => {
  const brandOk = stage("brand", "completed", { approval: { status: "approved" } });
  const failed = { ...stage("ads", "failed"), message: "Podaj markę, na której reklamach się wzorujemy." };
  const step = nextStepOf({ ...product("fajka", [ready, stage("research", "completed"), brandOk, failed]), ad: { manual: true } } as any);
  expect(step).toMatchObject({ kind: "competitor", label: "Wpisz markę konkurencji", tab: "ads" });
  expect(step?.sessionId).toBeUndefined();
  const other = nextStepOf(product("inny", [ready, stage("research", "completed"), brandOk, { ...stage("ads", "failed"), message: "Przekroczono czas." }]) as any);
  expect(other?.kind).toBe("resume");
});

it("panel znalazł marki konkurencji: karta prosi o wybór jednej, bez „Wznów”", () => {
  const brandOk = stage("brand", "completed", { approval: { status: "approved" } });
  const ads = stage("ads", "partial", { brand_candidates: [{ id: 5, name: "Pluska" }], auto_search: true });
  const step = nextStepOf({ ...product("kran", [ready, stage("research", "completed"), brandOk, ads]), ad: { manual: true } } as any);
  expect(step).toMatchObject({ kind: "competitor", label: "Wybierz markę konkurencji", tab: "ads" });
});

it("limit kosztu: karta proponuje „Zwiększ limit o 10 USD i wznów” zamiast pustego „Wznów”", () => {
  const failed = { ...stage("research", "failed"), message: "Osiągnięto limit rezerw kosztu sesji." };
  const step = nextStepOf(product("otwieracz", [ready, failed]) as any);
  expect(step).toMatchObject({ kind: "resume", label: "Research: limit kosztu", extendBudget: true, sessionId: "research-s" });
});

it("dalej do kampanii: publikacja sklepu, Strona FB do ponowienia, uruchom kampanię", () => {
  const ours = [ready, stage("research", "completed"), stage("brand", "completed", { approval: { status: "approved" } }), stage("own", "completed")];
  const step = (extra: any) => nextStepOf({ ...product("p", ours), ...extra });
  expect(step({ store_status: "awaiting_publish" })).toMatchObject({ kind: "open", label: "Sklep czeka na publikację", tab: "page" });
  expect(step({ store_status: "queued", store_sale_stage: "setup", store_operator_wait: "price" })).toMatchObject({ kind: "open", label: "Sklep czeka na zatwierdzenie ceny", tab: "page" });
  expect(step({ store_ready: true, facebook_status: "manual", facebook_error: "brak logo" })).toMatchObject({ kind: "facebook", label: "Strona FB: nie założona", tone: "bad" });
  // Panel kampanii: po sklepie Strona marki, potem kampania; Strona bez dostępu do reklam to krok dla człowieka.
  expect(step({ store_ready: true })).toMatchObject({ kind: "campaign", label: "Następny krok: Strona marki", tone: "info", tab: "campaign", action: "Otwórz" });
  expect(step({ store_ready: true, facebook_status: "ready" })).toMatchObject({ kind: "campaign", label: "Następny krok: uruchom kampanię", tone: "info", tab: "campaign" });
  expect(step({ store_ready: true, facebook_status: "ready", facebook_promotion: "ABSENT" })).toMatchObject({ kind: "campaign", label: "Strona FB: bez dostępu do reklam", tone: "warn", tab: "campaign" });
  expect(step({ store_ready: true, campaign_status: "rejected" })).toMatchObject({ kind: "campaign", label: "Kampania: Meta odrzuciła kampanię", tone: "bad" });
  // Strona w kolejce i kampania w toku albo działająca to nie krok dla operatorki.
  expect(step({ store_ready: true, campaign_status: "processing" })).toBeNull();
  expect(step({ store_ready: true, campaign_status: "completed", facebook_status: "ready" })).toBeNull();
  // Utworzona wstrzymana: krok to „Wznów” w monitoringu panelu kampanii, nie nowy start.
  expect(step({ store_ready: true, campaign_status: "completed", campaign_waiting: true, facebook_status: "ready" })).toMatchObject({ kind: "campaign", label: "Kampania gotowa do uruchomienia", tone: "info", tab: "campaign" });
  expect(step({ store_status: "building" })).toBeNull();
});

it("własny produkt i produkt z Instagrama: brak marki konkurencji nie blokuje AliExpress, researchu ani marki", async () => {
  const { trackOf } = await import("./lib/pipeline");
  const photos = stage("store", "completed", { source_mode: "manual_v1", assets: [{ asset_id: "a" }] });
  const failed = { ...stage("ads", "failed"), message: "Brakuje marki konkurencji." };
  const candidates = stage("ads", "partial", { ads: [], brand_candidates: [{ id: 5, name: "Pluska" }] });
  for (const ad of [{ manual: true }, { manual: true, source: "instagram", instagram_source: { handle: "kanapka.example" } }]) {
    for (const ads of [failed, candidates]) {
      const p = { ...product("wlasny", [photos, ads]), ad } as any;
      expect(nextStepOf(p)?.label).toBe("Następny krok: AliExpress");
      const track = trackOf(p);
      expect(track.find(b => b.key === "supplier")?.state).toBe("todo");
      expect(track.find(b => b.key === "ads")).toMatchObject({ state: "todo" });
    }
  }
  // Produkt z GetHookd: AliExpress dalej czeka na reklamy i sklep konkurencji.
  expect(trackOf(product("gh", [photos, failed]) as any).find(b => b.key === "supplier")?.state).toBe("locked");
});

// Wybrana oferta potwierdzona jako niedostępna to krok przed researchem, marką i kampanią.
it("oferta niedostępna na AliExpress: krok „wybierz inną”, chwilowy brak odczytu nie wyprzedza kolejnych kroków", () => {
  const offer = (offer_refresh: any) => stage("supplier", "completed", { selected_product: { ready: true, product_id: "1005090000000003", sku_id: "12000100000000011", offer_refresh } });
  const unavailable = offer({ status: "unavailable", reason: "sku_unavailable", confirmed: { status: "unavailable", reason: "sku_unavailable" } });
  expect(nextStepOf(product("niedostepna", [unavailable]))).toEqual({ kind: "open", stage: "supplier", label: "AliExpress: oferta niedostępna — wybierz inną", tone: "bad", tab: "supplier" });
  expect(nextStepOf(product("gotowa-marka", [unavailable, stage("research", "completed"), stage("brand", "completed", { approval: { status: "approved" } })]))?.label).toBe("AliExpress: oferta niedostępna — wybierz inną");
  const variantOut = offer({ status: "unavailable", reason: "sku_unavailable", others_in_stock: 6, confirmed: { status: "unavailable", reason: "sku_unavailable" } });
  expect(nextStepOf(product("wariant", [variantOut]))?.label).toBe("AliExpress: główny wariant niedostępny — wybierz inny");
  expect(nextStepOf(product("chwilowo", [offer({ status: "unconfirmed", reason: "request_failed", confirmed: { status: "available" } })]))?.label).toBe("Następny krok: research");
});
