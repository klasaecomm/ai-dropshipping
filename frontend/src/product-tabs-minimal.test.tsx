// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { StoreTemplatePicker } from "./components/store-template-picker";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Wnętrza zakładek produktu: na wierzchu to, co mamy, decyzja
// i główna akcja; alternatywy, przyjęte odstępstwa, historia i rzadkie opcje zwinięte — bez utraty funkcji.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const buttons = (scope: ParentNode = container) => [...scope.querySelectorAll<HTMLButtonElement>("button")];
const byText = (text: string, scope: ParentNode = container) => buttons(scope).find(b => b.textContent?.trim() === text);

const selected = { ready: true, product_id: "1", sku_id: "11", url: "https://www.aliexpress.com/item/1.html", details: { title: "Fajka wodna" }, costs_pln: { product: 7140, shipping: 0, total: 7140, effective_date: "2026-10-30" },
  offer_refresh: { at: "2026-10-29T20:55:00Z", delivery: "10-15days" }, shipping_all: [{ serviceName: "STANDARD", freightAmount: 0, freightCurrency: "USD", estimatedDeliveryTime: "10-15days" }, { serviceName: "EXPRESS", freightAmount: 4, freightCurrency: "USD", estimatedDeliveryTime: "5-7days" }],
  shipping_service: "STANDARD", red_flags: ["Dostawa do Polski: 10–15 dni."] };
const proposals = [{ url: selected.url, title: "Fajka wodna", kind: "exact", total_pln: 71.4, selected: true, recommended: true, reasons: [] },
  { url: "https://www.aliexpress.com/item/2.html", title: "Inna fajka", kind: "exact", total_pln: 84.9, reasons: [] }];
const supplierResult = (flags: any) => ({ suppliers: [{ name: "Fajka", url: selected.url, sku_id: "11", exact_match: true, source_evidence: { variant: { offerSalePrice: 18, currency: "USD" }, shipping_options: [{ freightAmount: 0, freightCurrency: "USD" }] } }],
  recommended_supplier_url: selected.url, selected_product: { ...selected, ...flags }, proposals });
async function mountSupplier(flags: any = {}) {
  const result = supplierResult(flags);
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/supplier/view")) return Response.json({ product: { ...selected, ...flags } });
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "s1", stage: "supplier", status: "completed", result }, calls: [], assets: [] });
    if (url.includes("/start") || url.includes("/accept")) return Response.json({ id: "new", created: true });
    if (url.startsWith("/api/products/p1") && !url.includes("/colors")) return Response.json({ product: { id: "p1", name: "Fajka" }, stages: [{ key: "supplier", status: "completed", session_id: "s1", result }], sessions: [], assets: [] });
    return Response.json({});
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await settle(); });
  return transport;
}

it("AliExpress z wybraną ofertą: decyzja na wierzchu, nowe szukanie w „⋯”, najlepsze oferty i dostawy zwinięte", async () => {
  const transport = await mountSupplier();
  const side = container.querySelector(".pane-side")!;
  // Niezaakceptowane odstępstwo to decyzja przed ofertą, z akcją.
  const decision = side.querySelector('.supplier-decision[aria-label="Oferta wymaga akceptacji"]')!;
  expect(decision.querySelector("strong")?.textContent).toBe("Oferta wymaga akceptacji");
  const reasons = decision.querySelector<HTMLDetailsElement>("details")!;
  expect(reasons.open).toBe(false);
  expect(reasons.querySelector("summary")?.textContent).toBe("Zobacz powody (1)");
  expect(reasons.textContent).toContain("Dostawa do Polski: 10–15 dni.");
  expect(decision.compareDocumentPosition(side.querySelector('[aria-label="Wybrana oferta"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Gotowa oferta: bez głównego przycisku startu, „Szukaj dostawcy od nowa” w „⋯” obok stanu.
  expect(byText("Znajdź dostawcę")).toBeUndefined();
  expect(container.querySelector(".stage-actions")).toBeNull();
  expect([...side.querySelectorAll(".stage-head .more-menu-item")].map(b => b.textContent)).toEqual(["Szukaj dostawcy od nowa"]);
  // Wybrana oferta: łączny koszt i dostawa z terminem; najlepsze oferty i opcje dostawy zwinięte, z liczbą.
  expect(side.querySelector(".side-facts")?.textContent?.replace(/\s/g, " ")).toContain("Łącznie71,40 zł");
  expect(side.querySelector(".side-facts")?.textContent).toContain("10–15 dni");
  const folds = [...side.querySelectorAll<HTMLDetailsElement>("details.fold")];
  expect(folds.map(f => [f.querySelector("summary")?.textContent, f.open])).toEqual([["Opcje dostawy2", false], ["Najlepsze oferty2", false]]);
  // Własny link zostaje na wierzchu.
  expect(side.querySelector('.supplier-link input[type="url"]')).not.toBeNull();
  await act(async () => { byText("Akceptuj ofertę")!.click(); await settle(); });
  expect(transport.mock.calls.some(([url, init]) => String(url).endsWith("/supplier/accept") && init?.method === "POST")).toBe(true);
});

it("przyjęte odstępstwa nie zasłaniają oferty: zwinięte pod ofertą", async () => {
  await mountSupplier({ red_flags_accepted: { flags: ["Dostawa do Polski: 10–15 dni."] } });
  expect(container.querySelector(".supplier-decision")).toBeNull();
  const accepted = [...container.querySelectorAll<HTMLDetailsElement>("details.fold")].find(f => f.querySelector("summary")?.textContent?.startsWith("Przyjęte odstępstwa"))!;
  expect(accepted.open).toBe(false);expect(accepted.textContent).toContain("Dostawa do Polski: 10–15 dni.");
});

it("Research: zdania na górze, listy jako rozwijane sekcje z liczbą i pierwszym punktem — bez ucinania", async () => {
  const research = { documents: { raport_asset_id: "d1" }, key_facts: { audience: "Kierowcy", big_idea: "Opona zawsze gotowa", pains: ["a", "b", "c", "d", "e"], objections: ["x"] } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/research-screens")) return Response.json({ screens: [] });
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "r1", stage: "research", status: "completed", result: research }, calls: [], assets: [] });
    return Response.json({ product: { id: "p1", name: "Kompresor" }, stages: [{ key: "supplier", status: "completed", result: { selected_product: { ready: true } } }, { key: "research", status: "completed", session_id: "r1", result: research }], sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="research" onBack={() => {}} />); await settle(); });
  const main = container.querySelector(".pane-main")!;
  expect([...main.querySelectorAll(".research-facts dt")].map(d => d.textContent)).toEqual(["Klient", "Wielka idea"]);
  const sections = [...main.querySelectorAll(".fact-section")] as HTMLDetailsElement[];
  expect(sections.map(s => s.querySelector(".fact-label")?.textContent)).toEqual(["Bóle", "Obiekcje"]);
  expect(sections.map(s => s.querySelector(".link-count")?.textContent)).toEqual(["5", "1"]);
  // Pierwsza sekcja otwarta, pozostałe zwinięte z pierwszym punktem w nagłówku; każda ma pełną listę (nic nie znika po cichu).
  expect(sections.map(s => s.open)).toEqual([true, false]);
  expect(sections[1].querySelector(".fact-preview")?.textContent).toBe("x");
  expect([...sections[0].querySelectorAll("li")].map(li => li.textContent)).toEqual(["a", "b", "c", "d", "e"]);
  // Bez rzędu linków „Wszystkie” w każdej karcie.
  expect(byText("Wszystkie (5)")).toBeUndefined();
  // Bez „Przejdź do marki”: zakładki stoją w nawigacji produktu.
  expect(byText("Przejdź do marki")).toBeUndefined();
});

const templates = [{ id: "vitrina", name: "Vitrina", description: "", poster_url: "/p.png", coverage: "", missing: [], version: "1", embed_url: "https://template.invalid/" }];
const launch = { launch: { state: "ready", domain: "chmurka.example", contact_email: "kontakt@chmurka.example" }, merchant: { name: "Firma", tax_id: "1" }, merchant_missing: [], status: "awaiting_publish", can_publish: true, sale_stage: "sale", design: { ready: true },
  offer: { price_approved: true, price: 24999, regular_price: 31299, discount_pct: 20, cogs: 7185, proposal: 24999, source: { price: 18, currency: "USD", shipping: 0, shipping_currency: "USD" }, fx_date: "2026-10-27" }, review: { passed: true, checks: [] } };
const storeCall = (builds: any[], versions: any) => vi.fn(async (body: any) => body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds }
  : body.action === "launch_status" ? launch : body.action === "versions" ? versions : body.action === "merchant_get" ? { merchant: launch.merchant, missing: [] } : {});

it("Nasz sklep: czekający na Ciebie sklep bez spinnera pracy i bez drugiego „Opublikuj”; nowy sklep i lista sklepów zwinięte", async () => {
  const build = { id: "b1", status: "awaiting_publish", build_mode: "full", sale_stage: "sale", template_id: "vitrina", candidate_url: "https://review.invalid/b1/", created_at: "2026-10-21T11:26:00Z", market_id: "pl-PL" };
  const versions = { source: { build_id: "b1", market_id: "pl-PL", domain: "chmurka.example" }, auto: true, countries: ["pl-PL"], waiting: null, publishable: [{ build_id: "b1", market_id: "pl-PL" }],
    versions: [{ market_id: "pl-PL", main: true, state: "awaiting_publish", reason: null, build_id: "b1", url: "https://chmurka.example/", live: false, auto: false }] };
  await act(async () => { root.render(<StoreTemplatePicker call={storeCall([build], versions)} products={[{ id: "p1", name: "Fajka" }]} initialProductId="p1" />); await settle(); });
  const side = container.querySelector(".pane-side")!;
  expect(side.querySelector(".stage-head .sts-state")?.textContent).toBe("Do publikacji");
  expect(side.querySelector('.status-note[data-tone="running"]')).toBeNull();
  // Jedyną gotową wersją jest pokazany sklep: jeden „Opublikuj”, bez „Opublikuj wszystkie gotowe wersje (1)” i bez pustej sekcji wersji.
  expect(buttons(side).filter(b => b.textContent === "Opublikuj")).toHaveLength(1);
  expect(buttons(side).some(b => b.textContent?.startsWith("Opublikuj wszystkie"))).toBe(false);
  expect(side.querySelector(".sts-versions")).toBeNull();
  const folds = Object.fromEntries([...side.querySelectorAll<HTMLDetailsElement>("details.fold")].map(f => [f.getAttribute("aria-label"), f.open]));
  expect(folds).toEqual({ "Twoje sklepy": false, "Nowy sklep": false });
});

it("Nasz sklep bez sklepów: wybór szablonu i „Zbuduj sklep” otwarte od razu", async () => {
  await act(async () => { root.render(<StoreTemplatePicker call={storeCall([], { source: null, auto: true, countries: ["pl-PL"], waiting: null, versions: [], publishable: [] })} products={[{ id: "p1", name: "Fajka" }]} initialProductId="p1" />); await settle(); });
  const fresh = container.querySelector<HTMLDetailsElement>('details[aria-label="Nowy sklep"]')!;
  expect(fresh.open).toBe(true);
  expect(fresh.querySelector(".sts-save")?.textContent).toBe("Zbuduj sklep · Vitrina");
  expect(container.querySelector('details[aria-label="Twoje sklepy"]')).toBeNull();
});

it("marka z częściowym wynikiem: „Wznów” na wierzchu, a „Zatwierdź markę” nie znika — czeka w „⋯”", async () => {
  const brand = { brand_flow: "research_v2", brand_scope: "visual_v1", name: "Chmurka", approval: { status: "pending" }, logo_asset_id: "l1", logo_candidates: [] };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "b1", stage: "brand", status: "partial", result: brand, can_resume: true }, calls: [], assets: [] });
    if (url.includes("/approve")) return Response.json({ ok: true });
    return Response.json({ product: { id: "p1", name: "Fajka" }, stages: [{ key: "supplier", status: "completed", result: { selected_product: { ready: true } } }, { key: "research", status: "completed", result: { documents: {} } },
      { key: "brand", status: "partial", session_id: "b1", result: brand }], sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="brand" onBack={() => {}} />); await settle(); });
  const row = container.querySelector(".stage-actions")!;
  expect([...row.children].filter(el => el.tagName === "BUTTON").map(b => b.textContent)).toEqual(["Wznów z zapisanych danych"]);
  await act(async () => { byText("Zatwierdź markę", row.querySelector(".more-menu")!)!.click(); await settle(); });
  expect(transport.mock.calls.filter(([, init]) => init?.method === "POST").map(([url, init]) => [String(url), JSON.parse(String(init!.body))])).toEqual([["/api/products/p1/brand/approve", { session_id: "b1" }]]);
});

// Dopisek „(imię data)” w powodzie oferty: zapisane flagi bez wewnętrznego
// dopisku, a flaga przyjęta przed zmianą treści nadal jest przyjęta.
const oldFlag = "Dostawa do Polski według AliExpress: 13–23 dni — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni”. Sklep przyjmie termin tej oferty sam, bez potwierdzania (Anna 2026-10-28) — jeśli jest za długi, weź inną ofertę.";
const newFlag = oldFlag.replace(" (Anna 2026-10-28)", "");
const oldWeak = "Słaby dostawca: 93 zamówień, ocena 4,6 (10 opinii) — poniżej minimum (Anna 2026-10-28).";
const newWeak = oldWeak.replace(" (Anna 2026-10-28)", "");
it("powód oferty bez wewnętrznej notki o autorze i dacie; przyjęta flaga zostaje przyjęta po nowej treści", async () => {
  await mountSupplier({ red_flags: [oldWeak] });
  const decision = container.querySelector('.supplier-decision[aria-label="Oferta wymaga akceptacji"]')!;
  expect(decision.textContent).toContain("Słaby dostawca: 93 zamówień");
  expect(container.textContent).not.toContain("Anna");
  expect(container.textContent).not.toContain("2026-10-28");
  await act(async () => root.unmount()); root = createRoot(container); vi.restoreAllMocks();
  await mountSupplier({ red_flags: [newWeak], red_flags_accepted: { flags: [oldWeak] } });
  expect(container.querySelector(".supplier-decision")).toBeNull();
  expect(container.textContent).not.toContain("Anna");
});

// Znany termin ponad 14 dni: sklep przyjmuje go sam, więc bez karty „Oferta wymaga akceptacji” — termin ma kolor
// ostrzeżenia przy dostawie, bez dodatkowych napisów. Inne zastrzeżenia zostają kartą, a akceptacja sprzed zmiany dalej działa.
const late = { offer_refresh: { at: "2026-10-29T20:55:00Z", delivery: "13-23days" }, shipping_service: "STANDARD",
  shipping_all: [{ serviceName: "STANDARD", freightAmount: 0, freightCurrency: "USD", estimatedDeliveryTime: "13-23days" }] };
it("sama flaga znanego terminu ponad 14 dni: bez karty i przycisku, termin w „Dostawa” w kolorze ostrzeżenia", async () => {
  await mountSupplier({ ...late, red_flags: [oldFlag] });
  expect(container.querySelector(".supplier-decision")).toBeNull();
  expect(byText("Akceptuj ofertę")).toBeUndefined();
  expect(container.textContent).not.toContain("Przyjęte odstępstwa");
  expect(container.textContent).not.toContain("dłużej niż zasada");
  // Jedna opcja: listy opcji nie ma, termin stoi w „Dostawa”.
  expect(container.querySelector(".supplier-shipping")).toBeNull();
  expect([...container.querySelectorAll(".side-facts .text-warning")].map(el => el.textContent)).toEqual(["13–23 dni"]);
});
it("opcje dostawy: termin ponad 14 dni w kolorze ostrzeżenia, w 14 dniach bez koloru", async () => {
  await mountSupplier({ ...late, red_flags: [newFlag], shipping_all: [...late.shipping_all, { serviceName: "EXPRESS", freightAmount: 4, freightCurrency: "USD", estimatedDeliveryTime: "5-7days" }] });
  const rows = [...container.querySelectorAll(".supplier-shipping-list label")];
  expect(rows.map(row => row.querySelector(".text-warning")?.textContent ?? null)).toEqual(["13–23 dni", null]);
  expect(rows[1].textContent).toContain("5–7 dni");
});
it("termin ponad 14 dni i słabe opinie: karta tylko z opiniami; akceptacja sprzed zmiany obejmuje opinie", async () => {
  await mountSupplier({ ...late, red_flags: [newFlag, newWeak] });
  const decision = container.querySelector('.supplier-decision[aria-label="Oferta wymaga akceptacji"]')!;
  expect(decision.querySelector("summary")?.textContent).toBe("Zobacz powody (1)");
  expect(decision.textContent).toContain("Słaby dostawca");
  expect(decision.textContent).not.toContain("13–23 dni");
  expect(byText("Akceptuj ofertę")).toBeDefined();
  await act(async () => root.unmount()); root = createRoot(container); vi.restoreAllMocks();
  await mountSupplier({ ...late, red_flags: [newFlag, newWeak], red_flags_accepted: { flags: [oldFlag, oldWeak] } });
  expect(container.querySelector(".supplier-decision")).toBeNull();
  const accepted = [...container.querySelectorAll<HTMLDetailsElement>("details.fold")].find(f => f.querySelector("summary")?.textContent?.startsWith("Przyjęte odstępstwa"))!;
  expect(accepted.querySelector("summary")?.textContent).toBe("Przyjęte odstępstwa1");
  expect(accepted.textContent).not.toContain("13–23 dni");
});
