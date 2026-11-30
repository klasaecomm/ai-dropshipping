// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { hiddenByLinkCheck, linkCheckDetails, linkCheckDetailsShown, linkCheckSummary, ProductWorkspace, supplierLinkChecks } from "./components/visual-product-workspace";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Zakładka AliExpress: „Wklej link do oferty” uruchamia sprawdzenie tylko tej oferty.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("wklejony link do AliExpress zleca sprawdzenie tej oferty", async () => {
  const product = { id: "p1", name: "Wiertło", brand_name: "Src", landing_page: "https://shop.example/p" };
  const session = { id: "s1", stage: "supplier", status: "partial", result: { suppliers: [], missing_requirements: ["Nie potwierdzono produktu o tym samym zastosowaniu z ceną i dostawą."] }, can_resume: true };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    if (url.includes("/start")) return Response.json({ id: "new", created: true });
    return Response.json({ product, stages: [{ key: "supplier", status: "partial", session_id: "s1", result: session.result }], sessions: [session], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  const input = container.querySelector(".supplier-link input") as HTMLInputElement;
  expect(input).not.toBeNull();
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "https://pl.aliexpress.com/item/1005006123456789.html?skuId=1200"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  const submit = [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === "Sprawdź")!;
  await act(async () => { submit.click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([url, init]: any) => String(url).endsWith("/stages/supplier/start") && init?.method === "POST") as any;
  expect(post).toBeTruthy();
  expect(JSON.parse(post[1].body)).toMatchObject({ supplier_url: "https://pl.aliexpress.com/item/1005006123456789.html?skuId=1200", request_id: expect.any(String) });
});

it("warianty: zamówienia i ocena, ostrzeżenie o części i wybór głównego wariantu", async () => {
  const product = { id: "p1", name: "Filtr", brand_name: "Src", landing_page: "https://shop.example/p" };
  const variant = { skuId: "61", label: "Fliter", offerSalePrice: "15.58", currency: "USD" };
  const selected = { ready: true, url: "https://www.aliexpress.com/item/1005000000000006.html", sku_id: "61", assets: [], details: { title: "Filter Shower Head" },
    reputation: { orders: 3000, rating: 4.8, reviews: 300, tier: "target", store: { storeName: "Clean Store" } }, part_warning: "Wybrany wariant „Fliter” może być samą częścią.",
    variants: [variant, { skuId: "62", label: "Silver 3 Filter", offerSalePrice: "38.90", currency: "USD" }, { skuId: "63", label: "Black 5 Filter", offerSalePrice: "44.10", currency: "USD" }] };
  const supplier = { url: selected.url, product_id: "1005000000000006", sku_id: "61", exact_match: true, reputation: selected.reputation,
    source_evidence: { variant, shipping_options: [{ freightAmount: "0", freightCurrency: "USD" }] } };
  const result = { suppliers: [supplier], recommended_supplier_url: selected.url, selected_product: selected };
  const session = { id: "s1", stage: "supplier", status: "completed", result };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    if (url.includes("/start")) return Response.json({ id: "new", created: true });
    return Response.json({ product, stages: [{ key: "supplier", status: "completed", session_id: "s1", result }], sessions: [session], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(container.textContent).toMatch(/3\s?000 zamówień · ocena 4,8 \(300 opinii\) · Clean Store/);
  expect(container.querySelector(".supplier-reputation b")).toBeNull();
  expect(container.textContent).toContain("Wybrany wariant „Fliter” może być samą częścią.");
  const click = async (label: string, index = 0) => { const b = [...container.querySelectorAll("button")].filter(x => x.textContent?.trim() === label)[index]; await act(async () => { b.click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); }); };
  // Warianty w jednym miejscu: przy ostrzeżeniu o części sekcja jest otwarta, główny wariant to jedna lista.
  const panel = container.querySelector<HTMLDetailsElement>(".variant-panel")!;
  expect(panel.open).toBe(true);
  expect(container.textContent).not.toContain("Kolory produktu");
  expect([...panel.querySelectorAll(".variant-card strong")].map(x => x.textContent)).toEqual(["Fliter", "Silver 3 Filter", "Black 5 Filter"]);
  expect(panel.querySelector(".variant-main-row summary")?.textContent).toBe("Fliter");
  const option = [...panel.querySelectorAll<HTMLButtonElement>('.variant-main-row [role="menuitemradio"]')].find(b => b.textContent?.startsWith("Silver 3 Filter"))!;
  await act(async () => { option.click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([url, init]: any) => String(url).endsWith("/stages/supplier/start") && init?.method === "POST") as any;
  expect(JSON.parse(post[1].body).supplier_url).toBe("https://www.aliexpress.com/item/1005000000000006.html?skuId=62");
});

it("link z „Dodaj własny produkt” jest gotowy do ustawienia jako dostawca jednym kliknięciem", async () => {
  const link = "https://pl.aliexpress.com/item/1005006123456789.html?skuId=1200";
  const product = { id: "p1", name: "Lampa", brand_name: "", landing_page: "https://www.aliexpress.com/item/1005006123456789.html",
    ad: { manual: true, aliexpress: { product_id: "1005006123456789", url: "https://www.aliexpress.com/item/1005006123456789.html", sku_id: "1200", link } } };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/start")) return Response.json({ id: "new", created: true });
    return Response.json({ product, stages: [{ key: "supplier", status: "idle" }], sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  // Krótki link zamiast całego surowego adresu.
  expect(container.querySelector(".supplier-mine a")?.getAttribute("href")).toBe(link);
  expect(container.querySelector(".supplier-mine")?.textContent).toContain("Otwórz na AliExpress");
  expect(container.querySelector(".supplier-mine")?.textContent).not.toContain(link);
  const set = [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === "Ustaw jako dostawcę")!;
  await act(async () => { set.click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([url, init]: any) => String(url).endsWith("/stages/supplier/start") && init?.method === "POST") as any;
  expect(JSON.parse(post[1].body)).toMatchObject({ supplier_url: link });
});

it("„Ustaw jako dostawcę” po wyszukiwaniu ze zgubioną odpowiedzią AI: jej decyzja zamyka tamto wyszukiwanie", async () => {
  const link = "https://www.aliexpress.com/item/1005006123456789.html";
  const product = { id: "p1", name: "Fajka", brand_name: "", landing_page: link, ad: { manual: true, aliexpress: { product_id: "1005006123456789", url: link } } };
  const session = { id: "s9", stage: "supplier", status: "interrupted", error: "fetch failed", result: null, can_resume: false,
    can_restart_after_missing_response: true, can_continue_after_missing_response: true, missing_response_call_ids: ["c1"] };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    if (url.includes("/start")) return Response.json({ id: "new", created: true });
    return Response.json({ product, stages: [{ key: "supplier", status: "interrupted", session_id: "s9" }], sessions: [session], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(container.querySelector(".supplier-mine")?.textContent).toContain("koszt pozostanie niepotwierdzony");
  const set = [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === "Ustaw jako dostawcę")!;
  await act(async () => { set.click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const post = transport.mock.calls.find(([url, init]: any) => String(url).endsWith("/stages/supplier/start") && init?.method === "POST") as any;
  expect(JSON.parse(post[1].body)).toMatchObject({ supplier_url: link, new_version: true, recovery_session_id: "s9", acknowledge_missing_response: true, confirmed_call_ids: ["c1"] });
});

it("link operatorki odpadł, a dostawca już był: wybrana oferta zostaje, powód linku wprost", async () => {
  const product = { id: "p1", name: "Szlafrok", brand_name: "Src", landing_page: "https://shop.example/p" };
  const variant = { skuId: "316", label: "Basic standard / One Size", offerSalePrice: "29.90", currency: "USD" };
  const selected = { ready: true, url: "https://www.aliexpress.com/item/1005090000000012.html", product_id: "1005090000000012", sku_id: "316", assets: [], details: { title: "Christmas Cloak" }, variants: [variant] };
  const supplier = { url: selected.url, product_id: selected.product_id, sku_id: "316", exact_match: true, source_evidence: { variant, shipping_options: [{ freightAmount: "0", freightCurrency: "USD" }] } };
  // Lista ofert z poprzedniego szukania z tą samą aukcją co odrzucony link — nie jest do wzięcia.
  const proposals = [{ url: selected.url, product_id: selected.product_id, sku_id: "316", kind: "exact", selected: true, title: "Christmas Cloak" },
    { url: "https://www.aliexpress.com/item/1005090000000013.html", product_id: "1005090000000013", sku_id: "891", kind: "exact", title: "Cozy Plush Robe FR" },
    // Inny wariant tej samej aukcji (np. z Chin) — powód dotyczy wskazanego wariantu, więc ten zostaje do wzięcia.
    { url: "https://www.aliexpress.com/item/1005090000000013.html?skuId=896", product_id: "1005090000000013", sku_id: "896", kind: "exact", title: "Cozy Plush Robe CN" },
    { url: "https://www.aliexpress.com/item/1005090000000010.html", product_id: "1005090000000010", sku_id: "1", kind: "exact", title: "Christmas Cape" }];
  // Dwa odrzucone linki od obecnego wyboru (najnowszy pierwszy): oba nie są do wzięcia, notka mówi o najnowszym.
  const result = { suppliers: [supplier], recommended_supplier_url: selected.url, selected_product: selected, proposals,
    link_checks: [{ product_id: "1005090000000013", sku_id: "891", scope: "variant", url: "https://www.aliexpress.com/item/1005090000000013.html", checked_at: new Date().toISOString(), session_id: "c2",
      problem: "Oferta 1005090000000013: AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — tego wariantu nie zamówimy do Polski. Strona AliExpress może pokazywać klientom dostawę, ale zamówień od sklepów, takich jak nasze, z tego magazynu do Polski nie przyjmuje." },
    { product_id: "1005090000000010", sku_id: "1", scope: "variant", url: "https://www.aliexpress.com/item/1005090000000010.html", checked_at: new Date(Date.now() - 3600_000).toISOString(), session_id: "c1",
      problem: "Oferta 1005090000000010: wskazany wariant nie ma towaru." }] };
  const session = { id: "s1", stage: "supplier", status: "completed", result };
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    return Response.json({ product, stages: [{ key: "supplier", status: "completed", session_id: "s1", result }], sessions: [session], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  const note = [...container.querySelectorAll(".status-note")].find(n => n.textContent?.includes("Inna oferta nie nadaje się do zamówienia"))!;
  // Tytuł mówi o innej (sprawdzanej) ofercie i że obecna zostaje; widoczna (zawijana) linia — krótki powód i kiedy sprawdzono;
  // pełne wyjaśnienie w „Szczegóły”, bez numeru oferty na początku.
  expect(note.querySelector(".status-note-title")?.textContent).toBe("Inna oferta nie nadaje się do zamówienia — zostaje obecna");
  expect(note.classList.contains("status-note-wrap")).toBe(true);
  // Sedno widoczne od razu (strona AliExpress pokazuje dostawę): bez powtarzających to samo „Szczegółów”.
  expect(note.querySelector(".status-note-text")?.textContent).toMatch(/^AliExpress nie przyjmie od nas zamówienia tego wariantu do Polski \(magazyn FR\), choć jego strona może pokazywać klientom dostawę\. Sprawdzono\s\d/);
  expect(note.querySelector(".status-note-details")).toBeNull();
  // Data i godzina sprawdzenia nie rozdzielą się na dwie linie.
  expect(note.querySelector(".status-note-text")?.textContent).toMatch(/Sprawdzono\u00a0\d+\.\d+,\u00a0\d/);
  expect(note.getAttribute("role")).toBe("status");
  // Link prowadzi do odrzuconego wariantu, nie do domyślnego wariantu aukcji.
  const link = [...note.querySelectorAll("a")].find(a => a.textContent?.includes("Otwórz odrzuconą ofertę"));
  expect(link?.getAttribute("href")).toContain("https://www.aliexpress.com/item/1005090000000013.html?pdp_ext_f=");
  expect(decodeURIComponent(link?.getAttribute("href") ?? "")).toContain('"sku_id":"891"');
  expect(container.querySelector('[aria-label="Wybrana oferta"]')?.textContent).toContain("Christmas Cloak");
  expect(container.textContent).not.toContain("Częściowy wynik");
  const offers = container.querySelector(".supplier-proposals")!;
  expect(offers.textContent).toContain("Cozy Plush Robe CN");
  expect(offers.textContent).not.toContain("Cozy Plush Robe FR");
  expect(offers.textContent).not.toContain("Christmas Cape");
});

it("krótki powód odrzuconej oferty i co nie jest do wzięcia", () => {
  expect(linkCheckSummary("Oferta 1: AliExpress nie wysyła żadnego wariantu tej aukcji do Polski (magazyn FR, ES) — zamówień od sklepów…")).toBe("AliExpress nie przyjmie od nas zamówienia żadnego wariantu tej aukcji do Polski (magazyn FR, ES), choć jego strona może pokazywać klientom dostawę.");
  expect(linkCheckSummary("Oferta 1: aukcja zniknęła z AliExpress (AliExpress nie zwraca żadnego wariantu).")).toBe("Aukcja zniknęła z AliExpress.");
  expect(linkCheckSummary("Oferta 1: wskazanego wariantu (SKU 123456) nie ma już w tej aukcji.")).toBe("Wskazanego wariantu nie ma już w tej aukcji.");
  expect(linkCheckSummary("Oferta 1: wskazany wariant „green” nie ma towaru.")).toBe("Wskazany wariant „green” nie ma towaru.");
  expect(linkCheckSummary("Oferta 1: wybrany wariant ma 0 sztuk.")).toBe("Wskazany wariant nie ma towaru.");
  // Inny powód (stary zapis): pierwsze zdanie od wielkiej litery, bez „Szczegółów”, gdy różnią się tylko wielkością litery.
  expect(linkCheckSummary("Oferta 1: nie potwierdzono kosztu i warunków dostawy do Polski.")).toBe("Nie potwierdzono kosztu i warunków dostawy do Polski.");
  expect(linkCheckDetailsShown("Oferta 1: nie potwierdzono kosztu i warunków dostawy do Polski.")).toBe("");
  expect(linkCheckDetailsShown("Oferta 1: AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — zamówień od sklepów nie przyjmuje.")).toBe("");
  const fr = { product_id: "1", sku_id: "a" }, cn = { product_id: "1", sku_id: "b" }, other = { product_id: "2", sku_id: "a" };
  const variantCheck = { product_id: "1", sku_id: "a", problem: "Oferta 1: AliExpress nie wysyła tego wariantu do Polski (magazyn FR)" };
  expect([fr, cn, other].map(p => hiddenByLinkCheck(p, variantCheck))).toEqual([true, false, false]);
  const goneCheck = { product_id: "1", sku_id: "a", problem: "Oferta 1: aukcja zniknęła z AliExpress" };
  expect([fr, cn, other, { ...cn, selected: true }].map(p => hiddenByLinkCheck(p, goneCheck))).toEqual([true, true, false, false]);
  expect(hiddenByLinkCheck(fr, null)).toBe(false);
  // Kilka odrzuconych linków — każdy liczy się, nie tylko ostatni.
  expect([fr, other].map(p => hiddenByLinkCheck(p, [variantCheck, { product_id: "2", sku_id: "a", problem: "Oferta 2: wskazany wariant nie ma towaru." }]))).toEqual([true, true]);
  // Rynki „na …” (Słowacja, Węgry).
  expect(linkCheckSummary("Oferta 1: AliExpress nie wysyła tego wariantu „no type-3” na Słowację (magazyn FR) — tego wariantu nie zamówimy na Słowację.")).toBe("AliExpress nie przyjmie od nas zamówienia tego wariantu „no type-3” na Słowację (magazyn FR), choć jego strona może pokazywać klientom dostawę.");
  // Nazwa wariantu z cudzysłowem (cale, „nie ma towaru” w nazwie) nie psuje rozpoznania trasy.
  expect(linkCheckSummary("Oferta 1: AliExpress nie wysyła tego wariantu „Ekran 10” nie ma towaru” do Polski (magazyn FR) — zamówień od sklepów nie przyjmuje.")).toBe("AliExpress nie przyjmie od nas zamówienia tego wariantu „Ekran 10” nie ma towaru” do Polski (magazyn FR), choć jego strona może pokazywać klientom dostawę.");
  expect(linkCheckSummary("Oferta 1: wskazany wariant „Ekran 10” czarny” nie ma towaru.")).toBe("Wskazany wariant „Ekran 10” czarny” nie ma towaru.");
  // Nierozpoznana trasa nie udaje braku towaru i zostawia pełny powód w „Szczegóły”.
  expect(linkCheckSummary("Oferta 1: AliExpress nie wysyła wariantu „nie ma towaru” w tej chwili.")).not.toContain("nie ma towaru.");
  expect(linkCheckDetailsShown("Oferta 1: AliExpress nie wysyła wariantu „X”. Sprzedawca nie ma towaru.")).toBe("AliExpress nie wysyła wariantu „X”. Sprzedawca nie ma towaru.");
  // Szczegóły: bez numerów ofert, od wielkiej litery; dawny zapis o wariancie bez „tej aukcji nie zamówimy”.
  expect(linkCheckDetails("Oferta 1: wybrany wariant ma 0 sztuk. Oferta 1: AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — tej aukcji nie zamówimy do Polski."))
    .toBe("Wybrany wariant ma 0 sztuk. AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — tego wariantu nie zamówimy do Polski.");
  // Zakres z serwera rozstrzyga: wariant — tylko ten SKU, cała aukcja — każdy jej wariant.
  expect([fr, cn].map(p => hiddenByLinkCheck(p, { product_id: "1", sku_id: "a", scope: "variant", problem: "aukcja zniknęła" }))).toEqual([true, false]);
  expect([fr, cn].map(p => hiddenByLinkCheck(p, { product_id: "1", sku_id: null, scope: "listing", problem: "x" }))).toEqual([true, true]);
  // Dawny zapis z pierwszej wersji (operator_check) liczy się jako najstarszy.
  expect(supplierLinkChecks({ link_checks: [{ product_id: "1" }], operator_check: { product_id: "2" } }).map(c => c.product_id)).toEqual(["1", "2"]);
});

it("notka o odrzuconej ofercie znika po dobie, ukrycie na liście zostaje", async () => {
  const product = { id: "p1", name: "Szlafrok", brand_name: "Src", landing_page: "https://shop.example/p" };
  const variant = { skuId: "316", label: "Basic standard / One Size", offerSalePrice: "29.90", currency: "USD" };
  const selected = { ready: true, url: "https://www.aliexpress.com/item/1005090000000012.html", product_id: "1005090000000012", sku_id: "316", assets: [], details: { title: "Christmas Cloak" }, variants: [variant] };
  const supplier = { url: selected.url, product_id: selected.product_id, sku_id: "316", exact_match: true, source_evidence: { variant, shipping_options: [{ freightAmount: "0", freightCurrency: "USD" }] } };
  const proposals = [{ url: selected.url, product_id: selected.product_id, sku_id: "316", kind: "exact", selected: true, title: "Christmas Cloak" },
    { url: "https://www.aliexpress.com/item/1005090000000013.html", product_id: "1005090000000013", sku_id: "891", kind: "exact", title: "Cozy Plush Robe FR" },
    { url: "https://www.aliexpress.com/item/1005090000000010.html", product_id: "1005090000000010", sku_id: "1", kind: "exact", title: "Christmas Cape" }];
  const result = { suppliers: [supplier], recommended_supplier_url: selected.url, selected_product: selected, proposals,
    link_checks: [{ product_id: "1005090000000013", sku_id: "891", url: "https://www.aliexpress.com/item/1005090000000013.html", checked_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      problem: "Oferta 1005090000000013: AliExpress nie wysyła tego wariantu do Polski (magazyn FR)." }] };
  const session = { id: "s1", stage: "supplier", status: "completed", result };
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    return Response.json({ product, stages: [{ key: "supplier", status: "completed", session_id: "s1", result }], sessions: [session], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
  await act(async () => { await new Promise(r => setTimeout(r, 0)); });
  expect(container.textContent).not.toContain("Inna oferta nie nadaje się do zamówienia");
  const offers = container.querySelector(".supplier-proposals")!;
  expect(offers.textContent).toContain("Christmas Cape");
  expect(offers.textContent).not.toContain("Cozy Plush Robe FR");
});

it("odrzucony inny wariant tej samej aukcji: „Inny wariant… zostaje obecny”; zniknięta aukcja bez linku i bez powtórzonych „Szczegółów”", async () => {
  const product = { id: "p1", name: "Szlafrok", brand_name: "Src", landing_page: "https://shop.example/p" };
  const variant = { skuId: "316", label: "Basic standard / One Size", offerSalePrice: "29.90", currency: "USD" };
  const selected = { ready: true, url: "https://www.aliexpress.com/item/1005090000000012.html", product_id: "1005090000000012", sku_id: "316", assets: [], details: { title: "Christmas Cloak" }, variants: [variant] };
  const supplier = { url: selected.url, product_id: selected.product_id, sku_id: "316", exact_match: true, source_evidence: { variant, shipping_options: [{ freightAmount: "0", freightCurrency: "USD" }] } };
  const render = async (check: any) => {
    const result = { suppliers: [supplier], recommended_supplier_url: selected.url, selected_product: selected, link_checks: [check] };
    const session = { id: "s1", stage: "supplier", status: "completed", result };
    vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
      const url = String(input);
      if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
      return Response.json({ product, stages: [{ key: "supplier", status: "completed", session_id: "s1", result }], sessions: [session], assets: [] });
    });
    await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />); await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    return container.querySelector(".status-note-wrap")!;
  };
  const same = await render({ product_id: "1005090000000012", sku_id: "321", scope: "variant", checked_at: new Date().toISOString(),
    problem: "Oferta 1005090000000012: AliExpress nie wysyła tego wariantu do Polski (magazyn FR) — zamówień od sklepów, takich jak nasze, z tego magazynu do Polski nie przyjmuje." });
  expect(same.querySelector(".status-note-title")?.textContent).toBe("Inny wariant nie nadaje się do zamówienia — zostaje obecny");
  expect(same.querySelector(".status-note-text")?.textContent).toMatch(/^AliExpress nie przyjmie od nas zamówienia tego wariantu do Polski \(magazyn FR\)/);
  expect([...same.querySelectorAll("a")].find(a => a.textContent === "Otwórz odrzucony wariant")?.getAttribute("href")).toContain("1005090000000012.html?pdp_ext_f=");
  await act(async () => root.unmount()); root = createRoot(container);
  const gone = await render({ product_id: "1005090000000007", scope: "listing", checked_at: new Date().toISOString(), url: "https://evil.example/x",
    problem: "Oferta 1005090000000007: aukcja zniknęła z AliExpress (AliExpress nie zwraca żadnego wariantu)." });
  expect(gone.querySelector(".status-note-title")?.textContent).toBe("Inna oferta nie nadaje się do zamówienia — zostaje obecna");
  expect(gone.querySelector(".status-note-text")?.textContent).toMatch(/^Aukcja zniknęła z AliExpress\. Sprawdzono\s/);
  expect(gone.querySelector("a")).toBeNull();
  expect(gone.querySelector(".status-note-details")).toBeNull();
});
