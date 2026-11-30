// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Zakładka AliExpress nie może mówić „AliExpress ✓ Gotowe”, gdy strona oferty odpowiada „Sorry, this item is no longer
// available!”. Dane przykładowe: oferta 1005090000000003 / SKU 12000100000000011 Kamyk Store i dwie inne zapisane.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const byText = (text: string) => [...container.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text);

const ID = "1005090000000003", SKU = "12000100000000011";
const NOT_REACHABLE = "AliExpress HTTP 502: AliExpress shipping options request rejected: queryShippingOptionForItem return not reachable (requestId=212e000000000000000000002)";
const CHOICE_90 = { serviceName: "CAINIAO_FULFILLMENT_STD", freightAmount: 0.99, freightCurrency: "USD", estimatedDeliveryTime: "90", errorCode: "0" };
const offer = (product_id: string, sku_id: string, name: string, extra: any = {}) => ({ url: `https://www.aliexpress.com/item/${product_id}.html`, product_id, sku_id, name, exact_match: true, price: 10.8, currency: "USD",
  ordersCount: 2000, averageRating: 4.7, source_evidence: { variant: { offerSalePrice: 10.8, currency: "USD" }, shipping_options: [CHOICE_90] }, ...extra });
const suppliers = [offer("1005090000000004", "12000100000000012", "ALFA Choice Store", { variant: "White" }), offer("1005090000000006", "12000100000000014", "Shop1000000001 Store", { variant: "Blue", ordersCount: 47 }),
  offer(ID, SKU, "Kamyk Store", { variant: "White / USB Type-C / China Mainland", ordersCount: 4200 })];
const sealer = (offer_refresh: any) => ({ ready: true, mode: "exact", url: `https://www.aliexpress.com/item/${ID}.html`, product_id: ID, sku_id: SKU, price: 10.20, currency: "USD",
  variant: { label: "White / USB Type-C / China Mainland", skuId: SKU, stock: 11, saleable: true }, details: { title: "Mini Bag Sealer" },
  costs_pln: { product: 4187, shipping: 374, total: 4561, effective_date: "2026-10-29" }, shipping_service: "CAINIAO_FULFILLMENT_STD", shipping_options: [CHOICE_90],
  red_flags: ["Dostawa do Polski według AliExpress: 90 (CAINIAO_FULFILLMENT_STD) — dłużej niż zasada „Wysyłka w 1 dzień roboczy, dostawa do 14 dni” albo bez jasnego terminu."],
  checked_at: "2026-10-16T14:12:06.963Z", reputation: { tier: "target", orders: 4200, rating: 4.9, reviews: 734 }, offer_refresh });
const UNAVAILABLE = { at: "2026-10-30T16:14:00.000Z", status: "unavailable", reason: "sku_unavailable", country: "PL", problem: "Wybrany wariant „White / USB Type-C / China Mainland” ma 0 sztuk na AliExpress.",
  detail: `oferta ${ID}, SKU ${SKU}, dostawa PL · stan 0 szt., saleable false · wysyłka: ${NOT_REACHABLE} · terminy: AliExpress HTTP 502: 505 - DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS`,
  sku: { found: true, stock: 0, saleable: false, label: "White / USB Type-C / China Mainland" }, confirmed: { status: "unavailable", at: "2026-10-30T16:14:00.000Z", reason: "sku_unavailable", problem: "Wybrany wariant „White / USB Type-C / China Mainland” ma 0 sztuk na AliExpress." } };

async function mount(offer_refresh: any, extra: any = {}, afterRefresh?: any) {
  const product = { ...sealer(offer_refresh), ...extra };
  const result = { suppliers, recommended_supplier_url: product.url, selected_product: product, selected_product_id: ID, selected_sku_id: SKU };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/supplier/view")) return Response.json({ product });
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "s1", stage: "supplier", status: "completed", result }, calls: [], assets: [] });
    if (url.includes("/supplier/refresh") && afterRefresh) product.offer_refresh = afterRefresh;
    if (url.includes("/start") || url.includes("/supplier/refresh")) return Response.json({ id: "new", created: true });
    if (url.startsWith("/api/products/p1") && !url.includes("/colors")) return Response.json({ product: { id: "p1", name: "Ręczna zgrzewarka do woreczków" }, stages: [{ key: "supplier", status: "completed", session_id: "s1", result }], sessions: [], assets: [] });
    return Response.json({});
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await settle(); });
  return transport;
}
const side = () => container.querySelector(".pane-side")!;
const posts = (transport: ReturnType<typeof vi.spyOn>): [string, any][] => transport.mock.calls.filter(([, init]: any) => init?.method === "POST").map(([url, init]: any) => [String(url), JSON.parse(init.body)]);

it("niedostępna oferta: „Niedostępna” zamiast „Gotowe”, jedno zdanie i „Sprawdź ponownie”, skutki zwinięte, link do SKU, inne oferty do sprawdzenia", async () => {
  const transport = await mount(UNAVAILABLE);
  // Otwarcie zakładki tylko czyta — żadnego odświeżania AliExpress ani nowego szukania przy GET.
  expect(posts(transport)).toEqual([]);
  expect(side().querySelector(".stage-head")?.textContent).toContain("Niedostępna");
  expect(side().querySelector(".stage-head")?.textContent).not.toContain("Gotowe");
  expect(container.querySelector('.stage-nav button[aria-label="AliExpress"] .tab-state')?.getAttribute("data-state")).toBe("error");
  const note = side().querySelector<HTMLElement>('.status-note[data-tone="error"]')!;
  expect(note.querySelector(".status-note-title")?.textContent).toBe("Oferta niedostępna na AliExpress");
  // Na wierzchu krótko (mieści się w panelu 360 px), pełny opis z nazwą wariantu pierwszy w „Szczegóły”.
  expect(note.querySelector(".status-note-text")?.textContent).toBe("Wybrany wariant: 0 sztuk.");
  const details = note.querySelector<HTMLDetailsElement>("details.status-note-details")!;
  expect(details.open).toBe(false);
  expect(details.querySelector("p")?.textContent).toMatch(/^Wybrany wariant „White \/ USB Type-C \/ China Mainland” ma 0 sztuk na AliExpress\. Sprawdzono .+, dostawa do Polski\.$/);
  expect(details.textContent).toContain("kasa sklepu nie przyjmie płatności za ten wariant");
  expect(details.textContent).toContain("DELIVERY_NOT_AVAILABLE_TO_YOUR_ADDRESS");
  // Akceptacja czerwonych flag nie ma sensu przy ofercie, której nie da się kupić; „90” nie jest terminem.
  expect(side().querySelector('[aria-label="Oferta wymaga akceptacji"]')).toBeNull();
  const facts = side().querySelector(".side-facts")!.textContent!.replace(/\s/g, " ");
  expect(facts).toContain("Dostawa3,74 zł");expect(facts).not.toContain("90");expect(facts).toContain("White / USB Type-C / China Mainland");
  const link = [...side().querySelectorAll<HTMLAnchorElement>("a")].find(a => a.textContent === "Otwórz na AliExpress")!;
  expect(JSON.parse(new URL(link.href).searchParams.get("pdp_ext_f")!)).toEqual({ sku_id: SKU });
  expect(link.href.startsWith(`https://www.aliexpress.com/item/${ID}.html`)).toBe(true);
  expect(side().querySelector(".supplier-fresh")).toBeNull();
  // Inne zapisane oferty: zwinięte, bez wybranej, linki do ich SKU; sprawdzenie dopiero po kliknięciu.
  const others = [...side().querySelectorAll<HTMLDetailsElement>("details.fold")].find(f => f.querySelector("summary")?.textContent?.startsWith("Inne oferty z wyszukiwania"))!;
  expect(others.open).toBe(false);expect(others.querySelector("summary")?.textContent).toBe("Inne oferty z wyszukiwania2dane z dnia szukania");
  expect([...others.querySelectorAll("a")].map(a => a.textContent)).toEqual(["ALFA Choice Store", "Shop1000000001 Store"]);
  expect(JSON.parse(new URL(others.querySelector("a")!.href).searchParams.get("pdp_ext_f")!)).toEqual({ sku_id: "12000100000000012" });
  await act(async () => { byText("Sprawdź ponownie")!.click(); await settle(); });
  await act(async () => { others.querySelector<HTMLButtonElement>("button")!.click(); await settle(); });
  expect(posts(transport).map(([url, body]) => [url, body.supplier_url ?? null])).toEqual([
    ["/api/products/p1/supplier/refresh", null],
    ["/api/products/p1/stages/supplier/start", "https://www.aliexpress.com/item/1005090000000004.html?skuId=12000100000000012"]]);
});

it("błąd odświeżenia (zapis sprzed poprawki: 502 i „90”): „Nie potwierdzono”, bez „Gotowe” i bez „90” jako terminu", async () => {
  await mount({ at: "2026-10-29T22:14:42.029173+00:00", error: NOT_REACHABLE, service: "CAINIAO_FULFILLMENT_STD", delivery: "90", meets_rule: false });
  expect(side().querySelector(".stage-head")?.textContent).toContain("Nie potwierdzono");
  expect(container.querySelector('.stage-nav button[aria-label="AliExpress"] .tab-state')?.getAttribute("data-state")).toBe("attention");
  const note = side().querySelector<HTMLElement>('.status-note[data-tone="warning"]')!;
  expect(note.querySelector(".status-note-title")?.textContent).toBe("Nie potwierdzono dostępności");
  expect(note.querySelector(".status-note-text")?.textContent).toMatch(/^Brak odpowiedzi AliExpress · \d+\.\d+, \d+:\d+$/);
  expect(note.querySelector("details")?.textContent).toContain("Ostatnie sprawdzenie oferty na AliExpress nie powiodło się.");
  expect(note.querySelector("details")?.textContent).toContain("Brak wcześniejszego potwierdzenia");
  expect(note.querySelector("details")?.textContent).toContain("not reachable");
  expect(side().querySelector(".side-facts")?.textContent?.replace(/\s/g, " ")).toContain("Dostawa3,74 zł · termin nieznany");
  // Oferta nie jest potwierdzona jako niedostępna: decyzja o flagach zostaje, inne oferty nie wyskakują.
  expect(side().querySelector('[aria-label="Oferta wymaga akceptacji"]')).not.toBeNull();
  expect(side().textContent).not.toContain("Inne oferty z wyszukiwania");
});

it("sprawdzona dostępna oferta: bez notki, „Gotowe”, termin w dniach albo „termin nieznany” przy samym „90”", async () => {
  const available = { at: "2026-10-30T16:20:00.000Z", status: "available", reason: null, country: "PL", problem: null, detail: null, sku: { found: true, stock: 70, saleable: true, label: null },
    confirmed: { status: "available", at: "2026-10-30T16:20:00.000Z", reason: null, problem: null }, service: "CAINIAO_FULFILLMENT_STD", delivery: "8-13day", delivery_days: { min_days: 8, max_days: 13 }, meets_rule: true };
  await mount(available);
  expect(side().querySelector(".status-note")).toBeNull();
  expect(side().querySelector(".stage-head")?.textContent).toContain("Gotowe");
  expect(side().querySelector(".side-facts")?.textContent?.replace(/\s/g, " ")).toContain("Dostawa3,74 zł · 8–13 dni");
  expect(side().querySelector(".supplier-fresh")?.textContent).toMatch(/^Dostępność sprawdzona .+ · Odśwież$/);
  await act(async () => root.unmount());root = createRoot(container);vi.restoreAllMocks();
  await mount({ ...available, delivery: "90", delivery_days: { min_days: null, max_days: null }, meets_rule: false });
  expect(side().querySelector(".side-facts")?.textContent?.replace(/\s/g, " ")).toContain("Dostawa3,74 zł · termin nieznany");
});

// Niedostępne są tylko niektóre warianty: panel nie mówi „zero sztuk”, tylko że sztuk jest mało.
// Stan przykładowy: oferta 1005090000000001, główny „light gray 30x10cm” 0 sztuk; zapisana przy wyborze lista wariantów nieaktualna.
const MAT_MAIN = "12000100000000003";
const MAT_SAVED = [["12000100000000002", "black 40x10cm", 2], ["12000100000000009", "green 40x10cm", 1], [MAT_MAIN, "light gray 30x10cm", 1], ["12000100000000008", "green 30x10cm", 3], ["12000100000000001", "black 30x10cm", 21],
  ["12000100000000004", "light gray 40x10cm", 0], ["12000100000000007", "white 40x10cm", 0], ["12000100000000005", "dark gray 30x10cm", 0], ["12000100000000006", "white 30x10cm", 21]]
  .map(([skuId, label, stock]) => ({ skuId, label, stock, saleable: stock !== 0, offerSalePrice: 6.5, currency: "USD" }));
const MAT_NOW: Record<string, number> = { "12000100000000002": 3, "12000100000000009": 2, [MAT_MAIN]: 0, "12000100000000008": 1, "12000100000000001": 39, "12000100000000004": 2, "12000100000000007": 0, "12000100000000005": 0, "12000100000000006": 9 };
const matRefresh = (at: string) => ({ at, status: "unavailable", reason: "sku_unavailable", country: "PL", problem: "Wybrany wariant „light gray 30x10cm” ma 0 sztuk na AliExpress.", detail: "stan 0 szt.",
  sku: { found: true, stock: 0, saleable: false, label: "light gray 30x10cm" }, variants: Object.entries(MAT_NOW).map(([sku_id, stock]) => ({ sku_id, stock, saleable: stock > 0 })),
  confirmed: { status: "unavailable", at, reason: "sku_unavailable", problem: "Wybrany wariant „light gray 30x10cm” ma 0 sztuk na AliExpress." } });
const MAT = { sku_id: MAT_MAIN, variants: MAT_SAVED, variant: MAT_SAVED[2] };

it("wyprzedany sam główny wariant: nie „oferta niedostępna”, tylko ile wariantów ma towar, ile sztuk i co jest na wyczerpaniu", async () => {
  await mount(matRefresh("2026-11-05T13:32:07.897Z"), MAT);
  expect(side().querySelector(".stage-head")?.textContent).toContain("Wariant niedostępny");
  const note = side().querySelector<HTMLElement>('.status-note[data-tone="error"]')!;
  expect(note.querySelector(".status-note-title")?.textContent).toBe("Główny wariant niedostępny");
  expect(note.querySelector(".status-note-text")?.textContent).toBe("Towar ma 6 z 9 wariantów, razem 56 szt.");
  expect([...note.querySelectorAll(".supplier-stock-list li")].map(li => li.textContent)).toEqual(["black 30x10cm: 39 szt.", "white 30x10cm: 9 szt.", "black 40x10cm: 3 szt.", "green 40x10cm: 2 szt.", "light gray 40x10cm: 2 szt.", "green 30x10cm: 1 szt."]);
  expect(note.textContent).toContain("Mało sztuk (mniej niż 10): 5 z 6 dostępnych wariantów.");
  // Lista wariantów otwarta i ze świeżym stanem: główny niedostępny (w zapisie miał 1 sztukę), „light gray 40x10cm” wrócił, dark gray wyprzedany.
  const panel = container.querySelector<HTMLDetailsElement>("details.variant-panel")!;
  expect(panel.open).toBe(true);
  expect(panel.querySelector("summary")?.textContent).toContain("z towarem 6 z 9");
  const card = (name: string) => panel.querySelector<HTMLElement>(`[aria-label="Wariant ${name}"]`)!.textContent!;
  expect(card("light gray 30x10cm")).toContain("niedostępny");
  expect(card("light gray 40x10cm")).toContain("mało: 2 szt.");expect(card("light gray 40x10cm")).not.toContain("niedostępny");
  expect(card("black 30x10cm")).toContain("39 szt.");expect(card("black 30x10cm")).not.toContain("mało");
  expect(card("dark gray 30x10cm")).toContain("niedostępny");
});

it("„Sprawdź ponownie”: po sprawdzeniu widać nową godzinę, także gdy wynik się nie zmienił", async () => {
  const later = matRefresh("2026-11-05T15:45:00.000Z");
  const transport = await mount(matRefresh("2026-11-05T13:32:07.897Z"), MAT, later);
  const at = () => side().querySelector(".supplier-checked-at")?.textContent;
  const before = at();
  expect(before).toMatch(/^sprawdzono 5\.11, \d+:32$/);
  await act(async () => { byText("Sprawdź ponownie")!.click(); });
  await act(async () => { await settle(); });
  expect(posts(transport).map(([url]) => url)).toEqual(["/api/products/p1/supplier/refresh"]);
  expect(at()).toMatch(/^sprawdzono 5\.11, \d+:45$/);
  expect(byText("Sprawdź ponownie")).toBeTruthy();
});

// Niski, ale prawdziwy stan nie uruchamia nowego szukania — „Sprawdź ponownie” czyta tylko tę samą
// ofertę, a szukanie od nowa było schowane w „⋯”. Przy małym stanie i przy braku towaru „Szukaj innej oferty” stoi obok.
it("mało sztuk: notka z liczbą sztuk i „Szukaj innej oferty”, które zleca nowe szukanie dostawcy", async () => {
  const low = { at: "2026-11-05T13:47:00.000Z", status: "available", reason: null, country: "PL", problem: null, detail: null, sku: { found: true, stock: 3, saleable: true, label: "light gray" },
    confirmed: { status: "available", at: "2026-11-05T13:47:00.000Z", reason: null, problem: null }, service: "CAINIAO_FULFILLMENT_STD", delivery: "8-13day", delivery_days: { min_days: 8, max_days: 13 }, meets_rule: true };
  const transport = await mount(low);
  const note = side().querySelector<HTMLElement>('.status-note[data-tone="warning"]')!;
  expect(note.textContent).toContain("Mało sztuk");
  expect(note.querySelector(".status-note-text")?.textContent).toBe("Wybrany wariant: 3 szt.");
  expect(note.querySelector("details")?.textContent).toContain("„Szukaj innej oferty” — AI poszuka tego produktu na innych aukcjach");
  expect(byText("Sprawdź ponownie")).toBeTruthy();
  await act(async () => { byText("Szukaj innej oferty")!.click(); await settle(); });
  expect(posts(transport).map(([url]) => url)).toEqual(["/api/products/p1/stages/supplier/start"]);
});

it("brak towaru: „Szukaj innej oferty” obok „Sprawdź ponownie”", async () => {
  const transport = await mount(UNAVAILABLE);
  const note = side().querySelector<HTMLElement>('.status-note[data-tone="error"]')!;
  expect([...note.querySelectorAll("button")].map(b => b.textContent?.trim())).toEqual(expect.arrayContaining(["Szukaj innej oferty", "Sprawdź ponownie"]));
  expect(note.querySelector("details")?.textContent).toContain("„Szukaj innej oferty”");
  await act(async () => { byText("Szukaj innej oferty")!.click(); await settle(); });
  expect(posts(transport).map(([url]) => url)).toEqual(["/api/products/p1/stages/supplier/start"]);
});
