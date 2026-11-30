// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreTemplatePicker } from "./components/store-template-picker";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
// Katalog zawsze podaje żywą stronę: oryginał albo jego stronę z hosta sklepów.
const mirror = (id: string) => `https://shops.example.com/szablony/${id}/`;
const templates = ["atelier", "vitrina"].map((id) => ({
  id,
  name: id,
  poster_url: `/${id}.jpg`,
  source_url: `https://${id}.example/`,
  embed_url: mirror(id),
  description: "Produkt",
  missing: ["Mobile"],
  coverage: "Scroll",
  version: "1",
}));
beforeEach(() => {
  // Podgląd sklepu to iframe; w testach nie ładujemy prawdziwych stron.
  (window as any).happyDOM.settings.disableIframePageLoading = true;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  host.remove();
});

it('serializes status reads and replaces stale progress after a failed poll until a fresh result arrives',async()=>{
 vi.useFakeTimers();let rejectRead:(error:Error)=>void;
 let reads=0;
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return{templates};
  if(body.action!=='list')return {};
  if(reads++===0)return{drafts:[],builds:[{id:'review',status:'reviewing',display_status:'Opus buduje sklep'}]};
  if(reads===2)return new Promise((_resolve,reject)=>{rejectRead=reject;});
  return{drafts:[],builds:[{id:'review',status:'reviewing',display_status:'Codex sprawdza sklep'}]};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId='p1'/>);});
 expect(host.textContent).toContain('Opus buduje sklep');
 await act(async()=>{await vi.advanceTimersByTimeAsync(10000);});expect(reads).toBe(2);
 await act(async()=>{rejectRead!(Error('Brak połączenia'));});
 expect(host.textContent).toContain('Brak aktualnego odczytu postępu');
 expect(host.textContent).not.toContain('Opus buduje sklep');
 await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(reads).toBe(3);expect(host.textContent).toContain('Codex sprawdza sklep');
 expect(host.textContent).not.toContain('Brak aktualnego odczytu postępu');
 expect(host.textContent).not.toContain('Brak połączenia');
});
const flush = () => new Promise((r) => setTimeout(r, 0));
it("restores saved selection and retries an uncertain save with the same request ID", async () => {
  let attempts = 0;
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list")
      return { drafts: [{ template_id: "vitrina", notes: "Dane zapisane" }] };
    if(body.action==='launch')return {build:{id:'build',status:'ready'}};
    if(body.action==='merchant_get')return {merchant:null,missing:['dane sprzedawcy']};
    if (body.action === "versions") return {};
    if (++attempts === 1) throw Error("Brak odpowiedzi");
    return { draft: { id: "saved" } };
  });
  await act(async () => {
    root.render(
      <StoreTemplatePicker
        call={call}
        products={[{ id: "p1", name: "Produkt" }]}
        initialProductId="p1"
      />,
    );
    await flush();
  });
  // Szablon to jego żywa strona w iframe, nigdy nagranie.
  expect(host.querySelector("iframe")!.getAttribute("src")).toBe(mirror("vitrina"));
  expect(host.querySelector("video")).toBeNull();
  expect(host.querySelector(".sts-browser-bar")!.textContent).toBe("vitrina.example");
  // Uwag nie ma: backend nie przekazuje ich kreatorowi, a stare notatki z testów wracały do formularza.
  expect(host.querySelector("textarea")).toBeNull();
  const button = host.querySelector<HTMLButtonElement>(".sts-save")!;
  await act(async () => {
    button.click();
    await flush();
  });
  expect(host.querySelector("[role=alert]")!.textContent).toBe(
    "Brak odpowiedzi",
  );
  await act(async () => {
    button.click();
    await flush();
  });
  const saves = call.mock.calls
    .map(([b]) => b)
    .filter((b) => b.action === "save");
  expect(saves).toHaveLength(2);
  expect(saves[1].request_id).toBe(saves[0].request_id);
  expect(host.textContent).toContain("Uruchomiono budowę sklepu");
  expect(saves[0].notes).toBe("");
  // Jeden przycisk: „Zbuduj sklep” zawsze zleca sklep do sprzedaży, bez osobnego podglądu wizualnego.
  expect(call.mock.calls.find(([b]) => b.action === "launch")![0].build_mode).toBe("full");
  expect(host.querySelectorAll(".sts-save")).toHaveLength(1);
  expect(host.textContent).not.toContain("Zbuduj sklep do sprzedaży");
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".sts-templates button")!.click();
    await flush();
  });
  expect(host.querySelector("iframe")!.getAttribute("src")).toBe(mirror("atelier"));
  expect(host.querySelector("video")).toBeNull();
  await act(async () => {
    button.click();
    await flush();
  });
  expect(call.mock.calls.filter(([b])=>b.action==='save').at(-1)![0].request_id).not.toBe(saves[0].request_id);
});

const shop = "https://shops.example.com/s/b1/abc/";
it('wznawia istniejący sklep po potwierdzeniu dostawy, bez zapisywania szablonu i nowej budowy',async()=>{
 let resumed=false;
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return {templates};
  if(body.action==='list')return {drafts:[],builds:[{id:'existing',template_id:'vitrina',build_mode:'full',sale_stage:'setup',status:resumed?'queued':'blocked',candidate_url:shop,can_resume_delivery:!resumed}]};
  if(body.action==='resume_delivery'){resumed=true;return {};}
  return {};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId='p1'/>);});
 const button=Array.from(host.querySelectorAll('button')).find(b=>b.textContent?.includes('Potwierdzam 14 dni — wznów'))!;
 await act(async()=>{button.click();});
 expect(call.mock.calls.find(([b])=>b.action==='resume_delivery')?.[0]).toEqual({action:'resume_delivery',build_id:'existing',product_id:'p1'});
 expect(call.mock.calls.some(([b])=>['save','launch'].includes(b.action))).toBe(false);
 expect(host.textContent).toContain('Wznowiono ten sam sklep');
 expect(host.querySelector('iframe')?.src.split('?')[0]).toBe(shop);
});
it("shows the built store as a real scrollable page with desktop and phone widths and a store history", async () => {
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates: templates.map((t) => ({ ...t, embed_url: t.id === "vitrina" ? `https://${t.id}.example/` : t.embed_url })) };
    if (body.action === "list") return { drafts: [{ template_id: "vitrina", notes: "" }], builds: [
      { id: "b2", status: "blocked", build_mode: "visual_preview", template_id: "atelier", error: "Brak zdjęć SKU", created_at: "2026-10-09T10:00:00Z" },
      { id: "b1", status: "ready", build_mode: "visual_preview", template_id: "vitrina", candidate_url: shop, live_url: shop, created_at: "2026-10-08T10:00:00Z" },
    ] };
    return {};
  });
  await act(async () => {
    root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />);
    await flush();
  });
  // Domyślnie gotowy sklep, nie nowsza zablokowana budowa.
  let frame = host.querySelector("iframe")!;
  expect(frame.getAttribute("src")!.split("?")[0]).toBe(shop);
  expect(frame.style.width).toBe("1440px");
  expect(frame.getAttribute("sandbox")).not.toContain("allow-top-navigation");
  expect(host.querySelector("video")).toBeNull();
  expect(host.querySelectorAll(".sts-history li")).toHaveLength(2);
  expect(host.querySelector(".sts-history [aria-current=true]")!.textContent).toContain("vitrina");
  // Domeny dotyczą tylko pełnej budowy, nie podglądu wizualnego.
  expect(call.mock.calls.some(([b]) => b.action === "launch_status")).toBe(false);
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".sts-segmented button:nth-child(2)")!.click();
    await flush();
  });
  frame = host.querySelector("iframe")!;
  expect(frame.getAttribute("src")!.split("?")[0]).toBe(shop);
  expect([frame.style.width, frame.style.height]).toEqual(["390px", "844px"]);
  // Budowa bez strony: powód i żywa strona szablonu (ten nie pozwala się osadzić, więc z hosta sklepów).
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".sts-history li:first-child button")!.click();
    await flush();
  });
  expect(host.querySelector(".sts-banner")!.textContent).toContain("Brak zdjęć SKU");
  expect(host.querySelector("iframe")!.getAttribute("src")).toBe(mirror("atelier"));
  expect(host.querySelector("video")).toBeNull();
  // Wybór szablonu pokazuje jego żywą stronę.
  await act(async () => {
    host.querySelector<HTMLButtonElement>(".sts-templates button:nth-child(2)")!.click();
    await flush();
  });
  expect(host.querySelector("iframe")!.getAttribute("src")).toBe("https://vitrina.example/");
  expect(host.querySelector(".sts-banner")).toBeNull();
});

it("keeps the panel still while the pointer is over a live page, so the store scrolls instead of the system", async () => {
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates: templates.map((t) => ({ ...t, embed_url: t.id === "vitrina" ? "https://vitrina.example/" : null })) };
    if (body.action === "list") return { drafts: [{ template_id: "vitrina" }], builds: [] };
    return {};
  });
  await act(async () => {
    root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />);
    await flush();
  });
  const browser = host.querySelector<HTMLElement>(".sts-browser")!;
  await act(async () => { browser.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })); });
  expect(document.documentElement.style.overflow).toBe("hidden");
  await act(async () => { browser.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body })); });
  expect(document.documentElement.style.overflow).toBe("");
  // Dotyk nie blokuje, a szablon bez żywej strony nie zatrzymuje panelu.
  await act(async () => { browser.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "touch" })); });
  expect(document.documentElement.style.overflow).toBe("");
  await act(async () => { browser.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "touch", relatedTarget: document.body })); });
  await act(async () => { host.querySelector<HTMLButtonElement>(".sts-templates button")!.click(); await flush(); });
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.querySelector(".sts-empty")!.textContent).toBe("Strona szablonu jest chwilowo niedostępna.");
  await act(async () => { host.querySelector<HTMLElement>(".sts-browser")!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })); });
  expect(document.documentElement.style.overflow).toBe("");
  // Zostawiona blokada znika razem z podglądem.
  await act(async () => { host.querySelector<HTMLButtonElement>(".sts-templates button:nth-child(2)")!.click(); await flush(); });
  await act(async () => { host.querySelector<HTMLElement>(".sts-browser")!.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })); });
  expect(document.documentElement.style.overflow).toBe("hidden");
  await act(async () => root.render(<></>));
  expect(document.documentElement.style.overflow).toBe("");
});

it("does not flash a template while the product's stores are loading", async () => {
  let list!: (value: any) => void;
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list") return new Promise((resolve) => { list = resolve; });
    return {};
  });
  await act(async () => {
    root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />);
    await flush();
  });
  // Najpierw było nagranie domyślnego szablonu, a po chwili sklep produktu — teraz tylko „Wczytywanie”.
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.querySelector("video")).toBeNull();
  expect(host.querySelector(".sts-stage [role=status]")!.textContent).toContain("Wczytywanie sklepu");
  await act(async () => {
    list({ drafts: [{ template_id: "vitrina" }], builds: [{ id: "b1", status: "ready", template_id: "vitrina", candidate_url: shop, live_url: shop }] });
    await flush();
  });
  expect(host.querySelector("iframe")!.getAttribute("src")!.split("?")[0]).toBe(shop);
  expect(call.mock.calls.filter(([b]) => b.action === "list")).toHaveLength(1);
});

it("launches a sale-ready store next to the visual preview and keeps merchant data editable before any build", async () => {
  const saved: any[] = [];
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list") return { drafts: [], builds: [] };
    if (body.action === "merchant_get") return { merchant: null, missing: ["dane sprzedawcy"] };
    if (body.action === "merchant_save") { saved.push(body.merchant); if (saved.length === 1) throw Error("Popraw dane sprzedawcy: NIP"); return { merchant: body.merchant, missing: [] }; }
    if (body.action === "save") return { draft: { id: "d1" } };
    if (body.action === "launch") return { build: { id: "full-1", status: "queued", build_mode: body.build_mode } };
    if (body.action === "launch_status") return { launch: { state: "searching" }, quotes: [], merchant: null, merchant_missing: [], status: "queued", offer: null, can_publish: false };
    return {};
  });
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />); await flush(); });
  // Formularz sprzedawcy jest dostępny przed jakąkolwiek budową i otwarty, gdy danych brakuje.
  const form = host.querySelector<HTMLDetailsElement>(".sts-merchant")!;
  expect(form.open).toBe(true);expect(form.textContent).toContain("uzupełnij przed sklepem do sprzedaży");
  for (const name of ["name", "tax_id", "regon", "krs", "court", "share_capital", "address", "returns_address", "phone", "email"]) expect(form.querySelector(`input[name=${name}]`)).not.toBeNull();
  const type = (name: string, value: string) => { const input = form.querySelector<HTMLInputElement>(`input[name=${name}]`)!; const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!; setter.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
  await act(async () => { type("name", "Przykładowo sp. z o.o."); type("tax_id", "1234567890"); type("phone", "+48 500 000 000"); });
  const saveMerchant = [...form.querySelectorAll("button")].find((b) => b.textContent?.includes("Zapisz dane sprzedawcy"))!;
  await act(async () => { saveMerchant.click(); await flush(); });
  expect(form.textContent).toContain("Popraw dane sprzedawcy: NIP");expect(saved[0]).toMatchObject({ name: "Przykładowo sp. z o.o.", tax_id: "1234567890", country: "PL" });
  await act(async () => { type("tax_id", "1234563218"); saveMerchant.click(); await flush(); });
  expect(form.textContent).toContain("zapisane");
  // „Zbuduj sklep” zleca build_mode=full i od razu pokazuje panel sprzedaży.
  const full = host.querySelector<HTMLButtonElement>(".sts-save")!;
  await act(async () => { full.click(); await flush(); });
  expect(call.mock.calls.find(([b]) => b.action === "launch")![0]).toMatchObject({ build_mode: "full", draft_id: "d1" });
  expect(host.querySelector(".sts-sale")).not.toBeNull();expect(call.mock.calls.some(([b]) => b.action === "launch_status")).toBe(true);
});

it("price waits for the operator: proposal × 4 prefilled, „Zatwierdź cenę” sends it, no publish before approval", async () => {
  const status: any = { launch: { state: "ready", domain: "przykladowo.example", contact_email: "kontakt@przykladowo.example" }, quotes: [], merchant: { name: "Przykładowo sp. z o.o.", tax_id: "1234563218" }, merchant_missing: [], status: "awaiting_publish",
    offer: { price_approved: false, proposal: 13999, price: 13999, regular_price: 17499, discount_pct: 20, cogs: 3490, source: { price: 7.43, currency: "USD", shipping: 15.36, shipping_currency: "CNY" }, fx_date: "2026-10-09", free_shipping: true },
    purchase: null, receipt: null, review: { passed: true, checks: [] }, can_publish: true, live_url: null };
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list") return { drafts: [{ template_id: "vitrina" }], builds: [{ id: "full-1", status: status.status, build_mode: "full", template_id: "vitrina", candidate_url: shop, created_at: "2026-10-10T10:00:00Z" }] };
    if (body.action === "merchant_get") return { merchant: status.merchant, missing: [] };
    if (body.action === "launch_status") return status;
    return {};
  });
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />); await flush(); await flush(); });
  const panel = host.querySelector(".sts-sale")!;
  expect(panel.textContent).toContain("Cena czeka na Twoje zatwierdzenie");
  expect(panel.textContent).toContain("Najpierw zatwierdź cenę");
  expect([...panel.querySelectorAll("button")].some((b) => b.textContent === "Opublikuj")).toBe(false);
  const approve = [...panel.querySelectorAll("button")].find((b) => b.textContent === "Zatwierdź cenę")!;
  await act(async () => { approve.click(); await flush(); });
  expect(document.querySelector(".app-confirm")!.textContent).toContain("Zatwierdzić cenę 139,99");
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); await flush(); });
  expect(call.mock.calls.filter(([b]) => b.action === "manual_price").map(([b]) => b)).toEqual([{ action: "manual_price", build_id: "full-1", product_id: "p1", steps: [13999] }]);
});
it("shows the sale status without internals and publishes only after an explicit confirmed click — one „Opublikuj” = consent for the whole product", async () => {
  let status: any = { launch: { state: "ready", domain: "przykladowo.example", contact_email: "kontakt@przykladowo.example" }, quotes: [], merchant: { name: "Przykładowo sp. z o.o.", tax_id: "1234563218" }, merchant_missing: [], status: "awaiting_publish",
    offer: { price_approved: true, price: 13999, regular_price: 17499, discount_pct: 20, cogs: 3490, source: { price: 7.43, currency: "USD", shipping: 15.36, shipping_currency: "CNY" }, fx_date: "2026-10-09", free_shipping: true },
    purchase: { paid: true, email_delivered: true, orders: 1 }, receipt: { subject: "Przykładowo — potwierdzenie zamówienia", from: "Przykładowo <kontakt@przykladowo.example>", reply_to: "kontakt@przykladowo.example" },
    review: { passed: true, checks: Array.from({ length: 14 }, (_, i) => ({ name: `c${i}`, passed: true })) }, can_publish: true, live_url: null };
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list") return { drafts: [{ template_id: "vitrina" }], builds: [{ id: "full-1", status: status.status, build_mode: "full", template_id: "vitrina", candidate_url: shop, created_at: "2026-10-10T10:00:00Z" }] };
    if (body.action === "merchant_get") return { merchant: status.merchant, missing: [] };
    if (body.action === "launch_status") return status;
    if (body.action === "versions") return { source: { build_id: "full-1", market_id: "pl-PL", domain: "przykladowo.example" }, auto: true, countries: ["pl-PL"], waiting: null, publishable: [{ build_id: "full-1", market_id: "pl-PL" }],
      versions: [{ market_id: "pl-PL", main: true, state: "awaiting_publish", reason: null, build_id: "full-1", url: "https://przykladowo.example/", live: false, auto: false }] };
    return {};
  });
  // Jedno „Opublikuj” to zgoda na cały produkt: POST /api/products/:id/finale {action:'publish'}.
  const finalePosts: any[] = [];
  const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    if (String(url) !== "/api/products/p1/finale") return Response.json({});
    finalePosts.push(JSON.parse(String(init!.body))); status = { ...status, status: "publishing", can_publish: false };
    return Response.json({ result: { published: ["pl-PL"], waiting: [], refused: [] } });
  });
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />); await flush(); await flush(); });
  const panel = host.querySelector(".sts-sale")!;
  // Gotowe kroki to jeden wiersz z krótką wartością; szczegóły (regularna cena, nadawca) po rozwinięciu.
  expect(panel.textContent).toContain("przykladowo.example");expect(panel.textContent).toContain("7 z 8 gotowe");
  const row = (title: string) => [...panel.querySelectorAll(".sts-step")].find(s => s.querySelector("strong")?.textContent === title)!;
  expect(row("Cena").querySelector(".sts-step-summary")!.textContent).toMatch(/139,99\s*zł/);
  expect(row("Cena").textContent).toMatch(/Cena po przecenie 139,99\s*zł · na start 174,99\s*zł, potem sklep sam ją przekreśla · darmowa dostawa/);
  expect(row("Cena").querySelector("details")).not.toBeNull();
  expect(row("Zakup testowy").querySelector(".sts-step-summary")!.textContent).toBe("opłacony · mail dostarczony");
  expect(row("Potwierdzenie w Poczcie").querySelector(".sts-step-summary")!.textContent).toBe("„Przykładowo — potwierdzenie zamówienia”");
  expect(row("Odbiór").querySelector(".sts-step-summary")!.textContent).toBe("zaliczony · 14 sprawdzeń");
  // Bieżąca decyzja (publikacja) rozwinięta w karcie.
  expect(row("Publikacja").hasAttribute("data-current")).toBe(true);
  expect(panel.textContent).not.toMatch(/prompt|instrukcj|Opus|Codex/i);
  expect(host.querySelector(".sts-merchant")!.textContent).toContain("zapisane");
  const publish = [...panel.querySelectorAll("button")].find((b) => b.textContent === "Opublikuj")!;
  expect(publish.disabled).toBe(true);
  await act(async () => { panel.querySelector<HTMLInputElement>(".sts-step:last-child input[type=checkbox]")!.click(); });
  expect(publish.disabled).toBe(false);
  await act(async () => { publish.click(); await flush(); });
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  // Bez wczytanych profili rynków kraj to jego kod.
  expect(dialog.querySelector(".app-confirm-facts div")!.textContent).toBe("Terazpl-PL");
  expect(finalePosts).toEqual([]);
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); await flush(); });
  expect(finalePosts).toEqual([{ action: "publish" }]);
  expect(call.mock.calls.some(([b]) => b.action === "publish_approve")).toBe(false);
  expect(panel.textContent).toContain("Publikowanie…");
  fetchSpy.mockRestore();
});


it("hides domain and payment setup until the store design has passed its review", async () => {
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return {templates};
  if(body.action==='list')return {builds:[{id:'full-design',status:'building',build_mode:'full',sale_stage:'design',template_id:'vitrina'}],drafts:[]};
  if(body.action==='merchant_get')return {merchant:null,missing:['dane sprzedawcy']};
  if(body.action==='launch_status')return {sale_stage:'design',design:{ready:false},launch:null,quotes:[],status:'building',can_publish:false};
  return {};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId="p1"/>);await flush();});
 const panel=host.querySelector('.sts-sale')!;expect(panel.textContent).toContain('Wygląd sklepu');
 expect(host.querySelector('.sts-merchant')).toBeNull();expect(panel.querySelectorAll('.sts-step')).toHaveLength(1);expect(panel.querySelector('.sts-quotes')).toBeNull();
 expect(panel.textContent).not.toContain('Zatwierdź i kup domenę');expect(panel.textContent).not.toContain('Zakup testowy');
 expect(call.mock.calls.some(([b])=>['domain_refresh','domain_approve'].includes(b.action))).toBe(false);
});


it('replaces the template with the working page and refreshes it as new files arrive before review',async()=>{
 vi.useFakeTimers();let preview:string|null=null,candidate:string|null=null;let state='building';
 const url=(hash:string)=>`https://shops.example.com/s/build/working/${hash}/`;
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return {templates};
  if(body.action==='list')return {builds:[{id:'build',status:state,build_mode:'full',sale_stage:'design',template_id:'vitrina',preview_url:preview,preview_updated_at:'2026-10-16T13:00:00Z',candidate_url:candidate}],drafts:[]};
  if(body.action==='launch_status')return {sale_stage:'design',design:{ready:false},launch:null,quotes:[],status:state,can_publish:false};return {};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId="p1"/>);});
 expect(host.querySelector('iframe')!.src).toBe(mirror('vitrina'));
 preview=url('first');await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(host.querySelector('iframe')!.src.split('?')[0]).toBe(preview);expect(host.textContent).toContain('Podgląd w trakcie budowy');
 const first=host.querySelector('iframe');preview=url('second');await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(host.querySelector('iframe')!.src.split('?')[0]).toBe(preview);expect(host.querySelector('iframe')).not.toBe(first);
 state='reviewing';candidate='https://shops.example.com/s/build/final/';await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(host.querySelector('iframe')!.src.split('?')[0]).toBe(candidate);
 state='queued';await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});expect(host.querySelector('iframe')!.src.split('?')[0]).toBe(candidate);
 expect(host.querySelector('.sts-quotes')).toBeNull();
});

it('shows a failed edit on a store that already has a page, drops the stale saved note and keeps that store after reload',async()=>{
 vi.useFakeTimers();
 const gone='Środowisko wykonawcze nie ma już rozmowy tej sesji (wygasła po okresie przechowywania). Zleć poprawkę w panelu — ruszy w nowej sesji z paczką sklepu.';
 const edited=(extra:any)=>({id:'edited',build_mode:'visual_preview',template_id:'vitrina',candidate_url:shop,candidate_hash:'a'.repeat(64),created_at:'2026-10-10T10:00:00Z',...extra});
 let state:any=edited({status:'ready',can_edit:true,work_in_progress:false,last_edit:null});
 const other={id:'other',status:'ready',build_mode:'visual_preview',template_id:'atelier',candidate_url:'https://shops.example.com/s/other/abc/',created_at:'2026-10-20T10:00:00Z',last_edit:null};
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return {templates};
  if(body.action==='list')return {drafts:[],builds:[state]};
  if(body.action==='edit'){state=edited({status:'queued',edit_mode:'visual',can_edit:false,work_in_progress:true,last_edit:{id:'e1',status:'pending',error:null}});return {};}
  return {};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId='p1'/>);});
 // Edycja na żądanie: panel otwiera „Edytuj” w pasku podglądu.
 expect(host.querySelector('.sts-editor')).toBeNull();
 await act(async()=>{host.querySelector<HTMLButtonElement>('.sts-edit-toggle')!.click();});
 const area=host.querySelector<HTMLTextAreaElement>('.sts-editor textarea')!;
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(area,'daj możliwość kupienia 3/4/6 sztuk');area.dispatchEvent(new Event('input',{bubbles:true}));});
 await act(async()=>{host.querySelector('.sts-editor form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
 expect(call.mock.calls.filter(([b])=>b.action==='edit')).toHaveLength(1);
 expect(host.querySelector('.sts-editor')!.textContent).toContain('Poprawka zapisana');
 state=edited({status:'repairing',edit_mode:'visual',can_edit:false,work_in_progress:true,last_edit:{id:'e1',status:'in_progress',error:null}});
 await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(host.querySelector('.sts-editor')!.textContent).toContain('Poprawka zapisana');expect(host.querySelector('.sts-banner')).toBeNull();
 // Budowa ze stroną wstrzymana na poprawce: powód widać nad podglądem, a nie stary komunikat „Poprawka zapisana”.
 state=edited({status:'blocked',edit_mode:'visual',error:gone,can_edit:true,work_in_progress:false,last_edit:{id:'e1',status:'failed',error:gone}});
 await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(host.querySelector('.sts-editor')!.textContent).not.toContain('Poprawka zapisana');
 const banner=host.querySelector('.sts-banner')!;expect(banner.textContent).toContain('Poprawka nie powiodła się');expect(banner.textContent).toContain('nie ma już rozmowy tej sesji');
 expect(host.querySelector('[data-edit-state=failed]')!.textContent).toBe('Możesz zlecić poprawkę ponownie.');
 expect(host.querySelector('.sts-history [aria-current=true]')!.textContent).toContain('Poprawka nieudana');
 expect(host.querySelector('iframe')!.getAttribute('src')!.split('?')[0]).toBe(shop);
 // Po odświeżeniu panel wraca do sklepu z nieudaną poprawką, nie do nowszego gotowego sklepu.
 await act(async()=>root.unmount());root=createRoot(host);
 const reload=vi.fn(async(body:any)=>body.action==='catalog'?{templates}:body.action==='list'?{drafts:[],builds:[other,state]}:{});
 await act(async()=>{root.render(<StoreTemplatePicker call={reload} products={[{id:'p1',name:'Produkt'}]} initialProductId='p1'/>);});
 expect(host.querySelector('iframe')!.getAttribute('src')!.split('?')[0]).toBe(shop);expect(host.querySelector('.sts-banner')!.textContent).toContain('Poprawka nie powiodła się');
});
// „Usuń sklep”: po potwierdzeniu sklep znika z listy, a pokazany wraca do następnego gotowego.
it('deletes an idle store from the list after confirmation and shows the next ready store',async()=>{
 const shop='https://shops.example.com/s/',old={id:'old',status:'ready',template_id:'vitrina',candidate_url:shop+'old/a/',created_at:'2026-10-07T10:00:00Z',can_delete:true},
  latest={id:'new',status:'building',template_id:'atelier',created_at:'2026-10-21T10:00:00Z',can_delete:false,work_in_progress:true},kept={id:'kept',status:'ready',template_id:'atelier',candidate_url:shop+'kept/b/',created_at:'2026-10-05T10:00:00Z',can_delete:true};
 let builds:any[]=[latest,old,kept];
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return{templates};
  if(body.action==='list')return{drafts:[],builds};
  if(body.action==='delete'){builds=builds.filter(b=>b.id!==body.build_id);return{deleted:true};}
  return{};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId='p1'/>);await flush();});
 expect(host.querySelector('.sts-history [aria-current=true]')!.textContent).toContain('vitrina');
 expect([...host.querySelectorAll('.sts-history li')].map(li=>!!li.querySelector('.sts-history-delete'))).toEqual([false,true,true]);
 const remove=()=>host.querySelector<HTMLButtonElement>('.sts-history li:nth-child(2) .sts-history-delete')!;
 expect(remove().getAttribute('aria-label')).toBe('Usuń sklep vitrina');
 const answer=async(yes:boolean)=>{await act(async()=>{document.querySelector<HTMLButtonElement>(yes?'.app-confirm-yes':'.app-confirm-no')!.click();await flush();});};
 await act(async()=>{remove().click();await flush();});await answer(false);
 expect(call.mock.calls.some(([b])=>b.action==='delete')).toBe(false);
 await act(async()=>{remove().click();await flush();});await answer(true);
 expect(call.mock.calls.filter(([b])=>b.action==='delete').map(([b])=>[b.build_id,b.product_id])).toEqual([['old','p1']]);
 expect(host.querySelectorAll('.sts-history li')).toHaveLength(2);
 expect(host.querySelector('iframe')!.getAttribute('src')!.split('?')[0]).toBe(shop+'kept/b/');
});

it('adds operator notes on the working page while the store is being built and shows each note state',async()=>{
 vi.useFakeTimers();
 // Uwagi w trakcie budowy: bazą uwagi jest pokazany roboczy podgląd, nie kandydat; budowa nie zmienia stanu.
 const working='c'.repeat(64),preview=`https://shops.example.com/s/building/working/${working}/`;
 let notes:any[]=[];
 const building=()=>({id:'building',status:'building',build_mode:'visual_preview',template_id:'vitrina',preview_url:preview,preview_updated_at:'2026-10-21T12:00:00Z',candidate_url:null,can_edit:false,can_note:true,work_in_progress:true,last_edit:null,operator_notes:notes,created_at:'2026-10-21T11:00:00Z'});
 const call=vi.fn(async(body:any)=>{
  if(body.action==='catalog')return {templates};
  if(body.action==='list')return {drafts:[],builds:[building()]};
  if(body.action==='edit'){notes=[{id:'n1',notes:body.notes,state:'waiting',created_at:'2026-10-21T12:01:00Z'}];return {build:building(),edit:{id:'n1',kind:'note'}};}
  return {};
 });
 await act(async()=>{root.render(<StoreTemplatePicker call={call} products={[{id:'p1',name:'Produkt'}]} initialProductId='p1'/>);});
 expect(host.querySelector('iframe')!.src.split('?')[0]).toBe(preview);
 expect(host.querySelector('.sts-edit-toggle')!.textContent).toBe('Uwagi');
 await act(async()=>{host.querySelector<HTMLButtonElement>('.sts-edit-toggle')!.click();});
 const editor=host.querySelector('.sts-editor')!;expect(editor.textContent).toContain('Uwagi do trwającej budowy');
 expect(host.querySelector('.sts-build-note')!.textContent).toContain('dodawać do niej uwagi');
 const area=editor.querySelector<HTMLTextAreaElement>('textarea')!;expect(area.disabled).toBe(false);
 await act(async()=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(area,'Większe logo w nagłówku');area.dispatchEvent(new Event('input',{bubbles:true}));});
 const submit=editor.querySelector<HTMLButtonElement>('button[type=submit]')!;expect(submit.textContent).toBe('Dodaj uwagę');
 await act(async()=>{editor.querySelector('form')!.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});
 const sent=call.mock.calls.filter(([b])=>b.action==='edit');expect(sent).toHaveLength(1);
 expect(sent[0][0]).toMatchObject({build_id:'building',product_id:'p1',base_hash:working,notes:'Większe logo w nagłówku',target:null});
 expect(editor.textContent).toContain('Uwaga dodana');
 const state=()=>[...host.querySelectorAll('.sts-notes li')].map(li=>[li.querySelector('span')!.textContent,li.querySelector('em')!.textContent]);
 expect(state()).toEqual([['Większe logo w nagłówku','Czeka']]);
 notes=[{...notes[0],state:'delivered'},{id:'n2',notes:'Usuń stopkę autora',state:'waiting',target:{tag:'footer',text:'Made in Webflow'}}];
 await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(state()).toEqual([['Większe logo w nagłówku','Przekazana agentowi'],['Usuń stopkę autoraMade in Webflow','Czeka']]);
 notes=notes.map(n=>({...n,state:'applied'}));
 await act(async()=>{await vi.advanceTimersByTimeAsync(5000);});
 expect(state().map(s=>s[1])).toEqual(['Wprowadzona','Wprowadzona']);
});

// Edycja na żądanie: „Edytuj” w pasku podglądu otwiera panel nad podglądem; zamknięcie nie przeładowuje ramki
// (ten sam iframe, bez zmiany adresu), wyłącza wskazywanie elementu i zostawia szkic uwagi; „Zleć poprawkę” — po potwierdzeniu, raz.
it("edytor sklepu: otwarcie i zamknięcie bez przeładowania ramki, wskazywanie gaśnie, szkic zostaje, poprawka idzie raz", async () => {
  const page = "https://shops.example.com/s/ready/" + "b".repeat(64) + "/";
  const build = { id: "ready", status: "ready", build_mode: "visual_preview", template_id: "vitrina", candidate_url: page, candidate_hash: "b".repeat(64), can_edit: true, work_in_progress: false, last_edit: null, created_at: "2026-10-10T10:00:00Z" };
  const call = vi.fn(async (body: any) => body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds: [build] } : {});
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const frame = host.querySelector("iframe")!;
  const src = frame.src;
  const posted: any[] = [];
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: { postMessage: (data: any) => posted.push(data) } });
  // Domyślnie bez panelu edycji nad podglądem.
  expect(host.querySelector(".sts-editor")).toBeNull();
  const toggle = host.querySelector<HTMLButtonElement>(".sts-edit-toggle")!;
  expect(toggle.textContent).toBe("Edytuj");
  await act(async () => { toggle.click(); });
  const area = host.querySelector<HTMLTextAreaElement>(".sts-editor textarea")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Większy przycisk koszyka"); area.dispatchEvent(new Event("input", { bubbles: true })); });
  // Strona zgłasza gotowość, wskazywanie włącza podświetlanie elementów.
  await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { type: "store-studio-ready", channel: new URL(frame.src).searchParams.get("__studio") }, origin: new URL(page).origin, source: frame.contentWindow as any })); });
  const pickButton = [...host.querySelectorAll<HTMLButtonElement>(".sts-editor button")].find(b => b.textContent?.includes("Wskaż element"))!;
  await act(async () => { pickButton.click(); });
  expect(posted.at(-1)).toMatchObject({ type: "store-studio-mode", enabled: true });
  // Zamknięcie: ta sama ramka i adres, wskazywanie wyłączone, szkic zostaje po ponownym otwarciu.
  await act(async () => { host.querySelector<HTMLButtonElement>(".sts-editor-close")!.click(); });
  expect(host.querySelector(".sts-editor")).toBeNull();
  expect(host.querySelector("iframe")).toBe(frame);expect(frame.src).toBe(src);
  expect(posted.at(-1)).toMatchObject({ type: "store-studio-mode", enabled: false });
  await act(async () => { toggle.click(); });
  expect(host.querySelector<HTMLTextAreaElement>(".sts-editor textarea")!.value).toBe("Większy przycisk koszyka");
  expect(host.querySelector("iframe")).toBe(frame);
  await act(async () => { host.querySelector(".sts-editor form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  expect(call.mock.calls.filter(([b]) => b.action === "edit").map(([b]) => b)).toEqual([expect.objectContaining({ action: "edit", build_id: "ready", base_hash: "b".repeat(64), notes: "Większy przycisk koszyka" })]);
});

// Sklep czekający na cenę nie pokazuje naraz „Wygląd gotowy”, „Oczekiwanie na maszynę” i karty czekającej ceny. Stan: status
// queued w przygotowaniu sprzedaży, error = PRICE_WAIT, brak kroku kreatora — sklep czeka na człowieka, nie na maszynę.
it("sklep czekający na zatwierdzenie ceny: jeden stan w nagłówku, bez notki pracy maszyny, decyzja w kroku „Cena”", async () => {
  const hash = "c".repeat(64), page = `https://shops.example.com/s/d1000013-0000-4000-9000-000000000013/${hash}/`;
  const build = { id: "d1000013-0000-4000-9000-000000000013", status: "queued", build_mode: "full", sale_stage: "setup", template_id: "vitrina", candidate_url: page, candidate_hash: hash,
    design_completed_at: "2026-10-28T18:11:13Z", work_in_progress: false, operator_wait: "price", created_at: "2026-10-28T15:46:16Z",
    display_status: "Cena czeka na Twoje zatwierdzenie: w kroku „Cena” wpisz cenę (przelicznik podpowiada cenę AliExpress × 3 + dostawę) i kliknij „Zatwierdź cenę”." };
  const launch = { launch: { state: "ready", domain: "foliownik.example", contact_email: "kontakt@foliownik.example" }, quotes: [], merchant: { name: "Example Sp. z o.o.", tax_id: "5862" },
    merchant_missing: [], sale_stage: "setup", design: { ready: true, hash }, status: "queued", purchase: null, receipt: null, review: null, can_publish: false,
    offer: { price: 13599, regular_price: 16999, discount_pct: 20, manual_price: null, price_approved: false, proposal: 13599, cogs: 4777,
      source: { price: 10.74, currency: "USD", shipping: 0.99, shipping_currency: "USD" }, fx_date: "2026-10-30", rates: { USD: 3.9251 }, free_shipping: true } };
  const call = vi.fn(async (body: any) => body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds: [build] } : body.action === "launch_status" ? launch : {});
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Zgrzewarka" }]} initialProductId="p1" />); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const side = host.querySelector(".pane-side")!;
  expect(side.querySelector(".stage-head .sts-state")?.textContent).toBe("Czeka na cenę");
  expect(side.querySelector(".stage-head .sts-state")?.getAttribute("data-tone")).toBe("warn");
  expect(side.querySelector(".sts-progress")).toBeNull();
  expect(side.textContent).not.toContain("Oczekiwanie na maszynę");
  expect(side.textContent).not.toContain("Wygląd gotowy");
  expect(side.querySelector(".sts-sale")?.textContent).toContain("Cena czeka na Twoje zatwierdzenie.");
  expect([...side.querySelectorAll("button")].some(b => b.textContent === "Zatwierdź cenę")).toBe(true);
});

// Edycja sklepu w jednym słupku: uwaga na całą
// szerokość, pod nią wskazany element z pełnym tekstem i „Usuń”, niżej nazwane akcje jedna pod drugą — także przy wskazywaniu.
it("edytor sklepu: pole, wskazany element z długim tekstem i „Usuń”, akcje jedna pod drugą", async () => {
  const page = "https://shops.example.com/s/ready/" + "d".repeat(64) + "/";
  const build = { id: "ready", status: "ready", build_mode: "visual_preview", template_id: "vitrina", candidate_url: page, candidate_hash: "d".repeat(64), can_edit: true, work_in_progress: false, last_edit: null, created_at: "2026-10-10T10:00:00Z" };
  const call = vi.fn(async (body: any) => body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds: [build] } : {});
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const frame = host.querySelector("iframe")!;
  const posted: any[] = [];
  Object.defineProperty(frame, "contentWindow", { configurable: true, value: { postMessage: (data: any) => posted.push(data) } });
  await act(async () => { host.querySelector<HTMLButtonElement>(".sts-edit-toggle")!.click(); });
  const channel = new URL(frame.src).searchParams.get("__studio"), origin = new URL(page).origin;
  const send = async (data: any) => { await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: { channel, ...data }, origin, source: frame.contentWindow as any })); }); };
  await send({ type: "store-studio-ready" });
  const editor = host.querySelector(".sts-editor")!;
  const pick = () => [...editor.querySelectorAll<HTMLButtonElement>(".sts-edit-actions button")];
  expect(pick().map(b => b.textContent)).toEqual(["Wskaż element", "Zleć poprawkę"]);
  await act(async () => { pick()[0].click(); });
  expect(pick()[0].textContent).toBe("Anuluj wskazywanie");
  expect(pick()[0].getAttribute("aria-pressed")).toBe("true");
  expect(editor.querySelector('[role="status"]')?.textContent).toContain("Kliknij element na stronie");
  const text = "Listwa grzejna jest schowana pod pokrywą i osłonięta taśmą teflonową, więc nie parzy palców ani nie przypala folii — wystarczy docisnąć pokrywę i po trzech sekundach woreczek jest szczelnie zamknięty.";
  await send({ type: "store-studio-target", target: { selector: "main section:nth-child(4) p", tag: "p", text, viewport: { width: 1440, height: 900 }, scroll: { x: 0, y: 2380 }, rect: { x: 120, y: 300, width: 600, height: 80 }, point: { x: 200, y: 320 } } });
  // Kolejność: pole, wskazany element, akcje; pełny tekst elementu (zawija się) i „Usuń”.
  const form = editor.querySelector(".sts-edit-form")!;
  expect([...form.children].map(el => el.tagName === "TEXTAREA" ? "pole" : el.classList.contains("sts-edit-target") ? "element" : el.classList.contains("sts-edit-actions") ? "akcje" : "inne").filter(x => x !== "inne")).toEqual(["pole", "element", "akcje"]);
  const target = form.querySelector(".sts-edit-target")!;
  expect(target.querySelector("p")?.textContent).toBe(text);
  expect(pick().map(b => b.textContent)).toEqual(["Wskaż inny element", "Zleć poprawkę"]);
  await act(async () => { target.querySelector<HTMLButtonElement>(".sts-edit-target-remove")!.click(); });
  expect(editor.querySelector(".sts-edit-target")).toBeNull();
  expect(posted.at(-1)).toMatchObject({ type: "store-studio-mode", enabled: false });
});

// Wstrzymany sklep: notka o terminie dostawy tylko z klasyfikacji backendu, nie z tekstu raportu (raport o webhooku zawiera
// „mają dostawać”). Jedna przyczyna z backendu (blocker), konkretny problem i następny krok na wierzchu, raport agenta w „Szczegóły”.
const REVIEW_REPORT = "order_webhook / source_preference: backend zakłada zamówienia z source_preference=ALLOW_BACKUP i source_id=null zamiast FORCE_SOURCE, mimo poprawnego mapowania. Dowody (commerce_status): sourcing ma jedno źródło PRIMARY sourceId=34. Potrzebna zmiana po stronie backendu: zamówienia produktu z jednym źródłem PRIMARY mają dostawać source_preference=FORCE_SOURCE i source_id=34.";
const blockedStore = (extra: Record<string, unknown>) => ({ id: "d1000014-0000-4000-a000-000000000014", status: "blocked", build_mode: "full", sale_stage: "sale", template_id: "vitrina", candidate_url: shop,
  candidate_hash: "3".repeat(64), created_at: "2026-10-21T11:26:17Z", execution_state: "succeeded", can_edit: true, ...extra });
it("blokada po odbiorze: bez notki terminu dostawy, krótka przyczyna, raport w szczegółach i „Wznów odbiór”", async () => {
  let build: any = blockedStore({ error: REVIEW_REPORT, blocker: { kind: "review", checks: ["order_webhook"] }, can_resume_review: true, can_resume_delivery: false });
  const call = vi.fn(async (body: any) => {
    if (body.action === "catalog") return { templates };
    if (body.action === "list") return { drafts: [], builds: [build] };
    if (body.action === "resume_review") { build = { ...build, status: "repairing", error: null, blocker: null, can_resume_review: false, work_in_progress: true }; return { build }; }
    return {};
  });
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Lampa" }]} initialProductId="p1" />); for (let i = 0; i < 10; i++) await flush(); });
  const side = host.querySelector(".pane-side")!;
  expect(side.textContent).not.toContain("Sklep stoi na terminie dostawy");
  expect([...host.querySelectorAll("button")].some(b => b.textContent?.includes("Potwierdzam 14 dni"))).toBe(false);
  const banner = host.querySelector(".sts-banner")!;
  expect(banner.querySelector(".status-note-title")!.textContent).toBe("Odbiór nie przeszedł: webhook zamówienia");
  expect(banner.querySelector(".status-note-text")!.textContent).toContain("wznów odbiór po lewej");
  expect(banner.querySelector(".status-note-text")!.textContent).not.toContain("source_preference");
  expect(banner.querySelector("details")!.textContent).toContain("mają dostawać source_preference=FORCE_SOURCE");
  const resume = [...side.querySelectorAll("button")].find(b => b.textContent?.includes("Wznów odbiór"))!;
  await act(async () => { resume.click(); for (let i = 0; i < 10; i++) await flush(); });
  expect(call.mock.calls.find(([b]) => b.action === "resume_review")?.[0]).toEqual({ action: "resume_review", build_id: build.id, product_id: "p1" });
  expect(call.mock.calls.some(([b]) => ["confirm_delivery", "edit", "save", "launch"].includes(b.action))).toBe(false);
  expect(host.textContent).toContain("Wznowiono odbiór tego samego sklepu.");
  expect(host.querySelector(".sts-banner")).toBeNull();
});
it("prawdziwa blokada terminu: notka terminu i „Potwierdzam 14 dni”, bez „Wznów odbiór”", async () => {
  const build = blockedStore({ error: "Termin dostawy niepotwierdzony dla aktualnego SKU. catalog_product = AliExpress 1005090000000001.", blocker: { kind: "delivery" }, can_resume_review: false, can_resume_delivery: false });
  const call = vi.fn(async (body: any) => body.action === "catalog" ? { templates } : body.action === "list" ? { drafts: [], builds: [build] } : {});
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Rękawica" }]} initialProductId="p1" />); for (let i = 0; i < 10; i++) await flush(); });
  const side = host.querySelector(".pane-side")!;
  expect(side.textContent).toContain("Sklep stoi na terminie dostawy");
  expect([...side.querySelectorAll("button")].some(b => b.textContent?.includes("Potwierdzam 14 dni — kontynuuj"))).toBe(true);
  expect([...side.querySelectorAll("button")].some(b => b.textContent?.includes("Wznów odbiór"))).toBe(false);
  expect(host.querySelector(".sts-banner .status-note-title")!.textContent).toBe("Sklep czeka na potwierdzenie terminu dostawy");
});
it("szablon bez kadru albo z kadrem, który się nie wczytał, pokazuje sam opis — bez pustego obrazka", async () => {
  const call = vi.fn(async (body: any) => body.action === "catalog"
    ? { templates: [{ ...templates[0], poster_url: null, description: "Produkt w centrum" }, { ...templates[1], description: "Duże zdjęcia" }] }
    : body.action === "list" ? { drafts: [], builds: [] } : {});
  await act(async () => { root.render(<StoreTemplatePicker call={call} products={[{ id: "p1", name: "Produkt" }]} initialProductId="p1" />); await flush(); });
  const tiles = [...host.querySelectorAll(".sts-templates button")];
  expect(tiles).toHaveLength(2);
  expect(tiles[0].querySelector("img")).toBeNull();
  expect(tiles[0].querySelector(".sts-template-text")!.textContent).toBe("Produkt w centrum");
  expect(tiles[0].textContent).toContain("atelier");
  const img = tiles[1].querySelector("img")!;
  expect(img.getAttribute("src")).toBe("/vitrina.jpg");
  await act(async () => { img.dispatchEvent(new Event("error")); });
  expect(tiles[1].querySelector("img")).toBeNull();
  expect(tiles[1].querySelector(".sts-template-text")!.textContent).toBe("Duże zdjęcia");
});
