// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/product-workspace";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const product = { id: "p1", name: "Produkt", brand_name: "Konkurent", landing_page: "https://shop.example/products/exact" };
const assets = Array.from({ length: 9 }, (_, index) => ({ id: `source${index}`, name: `reklama-42-${index + 1}`, mime_type: index ? "image/jpeg" : "video/mp4", kind: "source", stage: "ads", session_id: "ads1", url: `/api/assets/source${index}` }));
const sourceResult = { ads: [{ id: 42, media_asset_ids: assets.map(asset => asset.id), selection_reason: "Ukryte uzasadnienie", transcript: "Ukryta transkrypcja" }] };
const respond = (data: unknown) => Promise.resolve(Response.json(data));
async function mount(tab: string, stages: any[] = [], ownAssets: any[] = [], adsResult: any = sourceResult, sessionOverride: any = {}, productData: any = product) {
  vi.spyOn(globalThis, "fetch").mockImplementation(input => {
    const url = String(input);
    if (url.includes("/api/store-builder")) return respond({templates:[{id:"atelier",name:"Atelier",video_url:"/api/store-builder/media/atelier.mp4",poster_url:"/poster.jpg",missing:[],coverage:"Scroll",version:"1"}],drafts:[]});
    if (url.includes("/sessions/ads1")) return respond({ session: { id: "ads1", stage: "ads", status: "completed", result: adsResult, prompt: "Ukryty prompt", input: { secret: "Ukryte dane" }, created_at: "2026-09-30", ...sessionOverride }, assets, calls: [{ tool: "archive_ads", status: "complete", message: "Ukryty log", created_at: "2026-09-30" }] });
    const stage = stages.find(item => item.session_id && url.includes(`/sessions/${item.session_id}`));
    if (stage) return respond({session:{id:stage.session_id,stage:stage.key,status:stage.status,result:stage.result,created_at:"2026-10-07",can_resume:true,...sessionOverride},assets:ownAssets,calls:[]});
    return respond({ product: productData, stages: [{ key: "ads", status: "completed", session_id: "ads1", result: adsResult }, ...(stages.some(stage => stage.key === "supplier") ? [] : [{ key: "supplier", status: "completed", result: { selected_product: { ready: true } } }]), ...stages], sessions: [], assets: [...assets, ...ownAssets] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab={tab} onBack={() => {}} />); await new Promise(resolve => setTimeout(resolve, 0)); });
}
beforeEach(() => {
  (window as any).happyDOM?.settings && ((window as any).happyDOM.settings.disableIframePageLoading = true);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("shows one playable advertisement for an MP4 and eight archived pictures and hides analysis", async () => {
  await mount("ads");
  // Film nie pobiera się przy wejściu: plakat z przyciskiem „Odtwórz”, odtwarzacz z kontrolkami dopiero po kliknięciu.
  expect(container.querySelectorAll("video")).toHaveLength(0);
  expect(container.querySelectorAll(".media-card")).toHaveLength(1);
  expect(container.querySelector(".media-card .media-play")?.textContent).toContain("Odtwórz");
  await act(async () => { (container.querySelector(".media-card .media-play") as HTMLButtonElement).click(); });
  const player = container.querySelector(".media-card video") as HTMLVideoElement;
  expect(player.getAttribute("src")).toBe("/api/assets/source0");
  expect(player.hasAttribute("controls")).toBe(true);
  expect(container.textContent).toContain("Reklamy konkurencji (1)");
  for (const hidden of ["Ukryte uzasadnienie", "Ukryta transkrypcja", "Ukryty prompt", "Ukryte dane", "Ukryty log", "Przebieg", "Formaty", "Wersje tego etapu"]) expect(container.textContent).not.toContain(hidden);
  // Etapy, które trwają: Kampania, Sprzedaż i Poczta produktu jako ostatnia grupa paska.
  expect(container.querySelectorAll("nav button")).toHaveLength(10);
  expect([...container.querySelectorAll('nav [role="group"]')].map(group => group.getAttribute("aria-label"))).toEqual(["Konkurencja", "Dostawca", "Nasze", "Na rynku"]);
  expect([...container.querySelectorAll("nav button")].map(button => button.getAttribute("aria-label"))).toEqual(["Reklamy konkurencji", "Sklep konkurencji", "AliExpress", "Research", "Nasza marka", "Nasze reklamy", "Nasz sklep", "Kampania", "Sprzedaż produktu", "Poczta produktu"]);
  expect(container.querySelector("textarea")).toBeNull();
  expect(container.querySelector(".visual-product-image")).toBeNull();
});

it("links the exact product page without embedding a broken HTML archive", async () => {
  await mount("store", [{ key: "store", status: "completed", result: { store_url: product.landing_page, preview_url: "/api/assets/archive", summary: "Ukryta analiza sklepu" } }]);
  expect(container.querySelector("iframe")).toBeNull();
  expect(container.querySelector(`a[href="${product.landing_page}"]`)).toBeTruthy();
  expect(container.textContent).toContain("Pobierz stronę sklepu");
  expect(container.textContent).not.toContain("Ukryta analiza sklepu");
  expect(container.querySelectorAll(".media-card")).toHaveLength(0);
});

it("keeps an explicit empty source selection at zero despite older archived advertisements", async () => {
  await mount("ads", [], [], { ads: [] });
  expect(container.querySelectorAll(".media-card")).toHaveLength(0);
  expect(container.querySelectorAll("video")).toHaveLength(0);
  // Zero bez liczby w nagłówku.
  expect(container.querySelector(".stage-head h2")?.textContent).toBe("Reklamy konkurencji");
});

it("shows the source timeout beside an empty grid without automatically retrying", async () => {
  await mount("ads", [], [], { ads: [] }, { status: "failed", error: "GetHookd HTTP 504; brak automatycznego ponowienia." });
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Nie otrzymaliśmy odpowiedzi na czas");
  expect(container.textContent).not.toContain("504");
  expect(container.textContent).not.toContain("HTTP");
  expect(container.querySelectorAll(".media-card")).toHaveLength(0);
  expect(container.textContent).toContain("Wznów z zapisanych danych");
  expect(vi.mocked(globalThis.fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("shows the saved brand palette and fonts when the model returned keyed objects", async () => {
  await mount("brand", [{ key: "brand", status: "completed", result: { name: "Suszek", colors: { primary: "#164E52", accent: "#A8C3B0", text: "#163033", background: "#F7F8F5" }, typography: { headings: { family: "Nunito Sans", weight: 700 }, body: { family: "Nunito Sans", weight: 400 } } } }]);
  expect(container.querySelectorAll(".visual-brand-colors span")).toHaveLength(4);
  expect(container.querySelector(".visual-brand")?.textContent).toContain("Nunito Sans");
  expect(vi.mocked(globalThis.fetch).mock.calls.every(([, init]) => !init?.method || init.method === "GET")).toBe(true);
});

it("shows the bare mark and the mark with the brand name side by side", async () => {
  const logo = (id: string) => ({ id, kind: "generated", stage: "brand", mime_type: "image/png", url: `/api/assets/${id}`, metadata: { purpose: "logo" } });
  await mount("brand", [{ key: "brand", status: "completed", result: { name: "Lampio", logo_mark_asset_id: "mark", logo_asset_id: "full", colors: [{ role: "primary", hex: "#1f2a44" }] } }], [logo("mark"), logo("full")]);
  expect([...container.querySelectorAll(".visual-brand-logos img")].map(img => img.getAttribute("src"))).toEqual(["/api/assets/mark", "/api/assets/full"]);
  expect(container.querySelector(".visual-brand-logos")?.textContent).toContain("Znak z nazwą");
  expect(container.querySelector(".visual-brand-colors")?.textContent).toContain("#1F2A44");
});

it("opens the reference picker for page tabs without loading old generated HTML", async () => {
  await mount("page", [{ key: "page", result: { preview_url: "/api/assets/old-page" } }]);
  expect(container.querySelector('nav button[aria-current="page"]')?.getAttribute("aria-label")).toBe("Nasz sklep");
  expect(container.querySelector('a[href="/api/assets/old-page"]')).toBeNull();
});

it("uses the actual browser-rendered preview and ignores the legacy HTML archive", async () => {
  await mount("store", [{ key: "store", result: { store_url: product.landing_page, preview_asset_id: "legacy-html", preview_url: "/api/assets/legacy-html", rendered_preview_asset_id: "rendered-preview", rendered_preview_url: "/api/assets/rendered-preview" } }]);
  expect(container.querySelector("iframe")).toBeNull();
  expect(container.querySelector(".visual-store-render img")?.getAttribute("src")).toBe("/api/assets/rendered-preview");
  expect(container.querySelector('a[href="/api/assets/legacy-html"]')).toBeNull();
  expect(container.querySelector(`a[href="${product.landing_page}"]`)).toBeTruthy();
});

it("shows every competitor product photo once in its largest size, without store furniture, inside the store tab", async () => {
  const photo = (id: string, name: string, size: number, mime = "image/jpeg") => ({ id, name, mime_type: mime, size_bytes: size, kind: "source", stage: "store", session_id: "store1", url: `/api/assets/${id}` });
  const files = [
    photo("main", "glove.jpg", 90_000), photo("main-small", "glove.jpg", 30_000), photo("main-thumb", "glove_360x360.jpg", 12_000), photo("main-width", "glove-1200.jpg", 40_000),
    photo("side", "glove-side.jpg", 80_000), photo("tiny", "detail.jpg", 4_000),
    photo("pay", "klarna_afterpay.jpg", 50_000), photo("social", "instagram-white-icon.webp", 19_000, "image/png"),
    photo("film", "demo.mp4", 2_000_000, "video/mp4"),
    { ...photo("render", "render.png", 900_000, "image/png"), metadata: { purpose: "store_render_preview" } },
  ];
  await mount("store", [{ key: "store", status: "completed", result: { assets: [...files, files[0]].map(file => ({ asset_id: file.id })) } }], files);
  expect(container.querySelector(".store-merged-media .pane-label")?.textContent).toBe("Ze strony konkurencji · 3");
  expect([...container.querySelectorAll(".store-merged-media a.media-frame img")].map(img => img.getAttribute("src"))).toEqual(["/api/assets/main", "/api/assets/side"]);
  // Film ma plakat i przycisk odtwarzania — nie pobiera się, dopóki ktoś go nie włączy.
  expect(container.querySelector(".store-merged-media .media-play")?.getAttribute("aria-label")).toContain("Odtwórz");
  expect(container.querySelector(".store-merged-media .media-frame:not(a) img")?.getAttribute("src")).toBe("/api/assets/film");
  expect(container.querySelector('nav button[aria-current="page"]')?.textContent).toBe("Sklep");
});

it("fixes own advertising count to selected competitor ads and sends no user format controls", async () => {
  await mount("creatives");
  const fetch = vi.mocked(globalThis.fetch);
  const read = fetch.getMockImplementation()!;
  let body: any;
  fetch.mockImplementation((input, init) => {
    if (String(input).endsWith("/start")) { body = JSON.parse(String(init?.body)); return respond({ id: "new" }); }
    return read(input, init);
  });
  expect(container.querySelector('input[type="number"]')).toBeNull();
  expect(container.querySelector(".stage-head h2")?.textContent).toBe("Nasze reklamy");
  // Jedyne pole: wybór reklam do skopiowania — nic nie jest zaznaczone za operatora.
  expect([...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map(i => [i.getAttribute("aria-label"), i.checked])).toEqual([["Skopiuj reklamę 42", false]]);
  const start = () => [...container.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.startsWith("Skopiuj wybrane"))!;
  expect(start().disabled).toBe(true);
  await act(async () => { container.querySelector<HTMLInputElement>('input[aria-label="Skopiuj reklamę 42"]')!.click(); });
  await act(async () => { start().click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(body.copy_ad_ids).toEqual(["42"]);
  expect(body.adCount).toBe(1);
  expect(body.formats).toBeUndefined();
  expect(body.hints).toBeUndefined();
});

it("has no own multimedia tab; an old #/media address falls back to competitor ads", async () => {
  await mount("media", [{ key: "media", status: "partial", session_id: "m1", result: { items: [], completion: { ready: 8, total: 18 } } }]);
  expect(container.textContent).not.toContain("Nasze multimedia");
  expect(container.textContent).not.toContain("8/18");
  expect(container.querySelector('nav button[aria-current="page"]')?.getAttribute("aria-label")).toBe("Reklamy konkurencji");
});

it("previews the current product-correct creative while brand approval is pending and excludes wrong geometry and history", async () => {
  const generated = { kind: "generated", stage: "creatives", mime_type: "video/mp4", metadata: { visual_review: { product_match: true, publication_ready: false, publication_issues: ["Brak weryfikacji dostępności nazwy marki"] } } };
  await mount("creatives", [{ key: "creatives", status: "partial", result: { creatives: [{ asset_id: "current" }, { asset_id: "wrong" }] } }], [
    { ...generated, id: "current" }, { ...generated, id: "history" },
    { ...generated, id: "wrong", metadata: { visual_review: { product_match: false, publication_ready: false } } },
  ]);
  expect(container.querySelectorAll(".media-play")).toHaveLength(1);
  expect(container.querySelector(".media-frame img")?.getAttribute("src")).toBe("/api/assets/current");
  expect(container.textContent).toContain("Do zatwierdzenia");
  expect(container.querySelector('img[src="/api/assets/wrong"]')).toBeNull();
  expect(container.querySelector('img[src="/api/assets/history"]')).toBeNull();
});

it("shows the cheapest exact verified AliExpress total and never labels similar offers as exact", async () => {
  const offer = { exact_match: true, currency: "USD", variant: "Biały", source_evidence: { variant: { offerSalePrice: "8", currency: "USD" }, shipping_options: [{ freightAmount: "3", freightCurrency: "USD" }] } };
  await mount("supplier", [{ key: "supplier", status: "completed", result: { selected_product: { ready: true }, suppliers: [
    { ...offer, name: "Droższy", url: "https://aliexpress.com/item/1", source_evidence: { ...offer.source_evidence, variant: { offerSalePrice: "12", currency: "USD" } } },
    { ...offer, name: "Najtańszy", url: "https://aliexpress.com/item/2" },
    { ...offer, exact_match: false, name: "Podobny", url: "https://aliexpress.com/item/3" },
  ] } }]);
  expect(container.textContent).toContain("Najtańszy");
  expect(container.textContent).not.toContain("11 USD");
  expect(container.textContent).toContain("Przeliczanie na zł");
  expect(container.textContent).not.toContain("Droższy");
  expect(container.textContent).not.toContain("Podobny");
});


it("hides a product-correct creative rejected for obstructive captions", async () => {
  await mount("creatives", [{ key: "creatives", status: "partial", result: { creatives: [{ asset_id: "bad-text" }] } }], [{ id: "bad-text", kind: "generated", stage: "creatives", mime_type: "video/mp4", metadata: { visual_review: { product_match: true, publication_ready: false, publication_issues: ["Napisy zasłaniają rzeczywisty produkt"] } } }]);
  expect(container.querySelectorAll(".media-card")).toHaveLength(0);
});

it("does not choose a cheapest supplier between incomparable currencies", async () => {
  const offer = (currency: string) => ({ exact_match: true, url: "https://aliexpress.com/item/1", source_evidence: { variant: { offerSalePrice: "8", currency }, shipping_options: [{ freightAmount: "3", freightCurrency: currency }] } });
  await mount("supplier", [{ key: "supplier", result: { suppliers: [offer("USD"), offer("PLN")] } }]);
  expect(container.querySelector('a[href="https://aliexpress.com/item/1"]')).toBeNull();
});

it("keeps a saved unfinished primary image visible for assessment without presenting rejected drafts as ready", async () => {
  await mount("creatives", [{ key: "creatives", status: "partial", result: { creatives: [], missing_requirements: ["Brak creatives."] } }], [
    { id: "pending", kind: "generated", stage: "creatives", mime_type: "image/png", metadata: { purpose: "product" } },
    { id: "rejected", kind: "generated", stage: "creatives", mime_type: "image/png", metadata: { visual_review: { product_match: false, publication_ready: false } } },
    { id: "intermediate", kind: "generated", stage: "creatives", mime_type: "image/png", metadata: { role: "intermediate" } },
  ]);
  expect(container.querySelector('img[src="/api/assets/pending"]')).toBeTruthy();
  expect(container.querySelectorAll(".media-card")).toHaveLength(1);
  expect(container.textContent).toContain("Czeka na ocenę");
  expect(container.textContent).toContain("Ten etap nie jest jeszcze kompletny");
  expect(container.textContent).not.toContain("Wystąpił problem");
});

it("follows a changed tab from browser navigation without remounting the workspace", async () => {
  await mount("ads");
  await act(async () => {root.render(<ProductWorkspace id="p1" initialTab="supplier" onBack={() => {}} />);await new Promise(resolve=>setTimeout(resolve,0));});
  expect(container.querySelector('nav button[aria-current="page"]')?.textContent).toBe("AliExpress");
  expect(container.querySelectorAll("video")).toHaveLength(0);
});

it("accepts a slow refresh instead of invalidating it every four seconds",async()=>{
  vi.useFakeTimers();
  let reads=0,resolveSession:(value:Response)=>void=()=>{};
  vi.spyOn(globalThis,"fetch").mockImplementation(input=>{
    if(String(input).includes("/sessions/")){reads++;return new Promise(resolve=>{resolveSession=resolve;});}
    return respond({product,stages:[{key:"creatives",status:"partial",session_id:"m1"}],sessions:[],assets:[]});
  });
  try {
    await act(async()=>{root.render(<ProductWorkspace id="p1" initialTab="creatives" onBack={()=>{}} />);await Promise.resolve();});
    await act(async()=>{await vi.advanceTimersByTimeAsync(9000);});
    expect(reads).toBe(1);
    await act(async()=>{resolveSession(Response.json({session:{id:"m1",stage:"creatives",status:"partial",can_resume:true,result:{creatives:[],missing_requirements:["Brak creatives."]}},calls:[],assets:[]}));await Promise.resolve();});
    expect(container.textContent).toContain("Wznów z zapisanych danych");
  } finally {vi.useRealTimers();}
});


it.each([false,true])("one store tab: downloaded media stay visible beside a failed preview, which can be resumed (explicit status: %s)",async(explicit)=>{
 const photo={id:"product-photo",name:"product.jpg",mime_type:"image/jpeg",size_bytes:90000,kind:"source",stage:"store",url:"/api/assets/product-photo"};
 const result={source_mode:"download_v1",store_url:product.landing_page,assets:[{asset_id:photo.id}],missing_assets:[],rendered_media_missing:[],render_error:"Render wymaga zapisanego HTML właściwej strony produktu.",missing_requirements:["Nie przygotowano rzeczywistego podglądu sklepu."],...(explicit?{media_download:{status:"completed",missing:[]}}:{})};
 await mount("store",[{key:"store",status:"partial",session_id:"store1",result}],[photo]);
 expect(container.querySelector(".store-merged-media .media-grid img")?.getAttribute("src")).toBe(photo.url);
 expect(container.querySelector(".store-merged-preview")?.textContent).toContain("Podgląd sklepu nie jest gotowy.");
 expect(container.querySelector('[role="alert"]')?.textContent).toContain("Podgląd sklepu nie jest jeszcze gotowy");expect(container.textContent).toContain("Wznów z zapisanych danych");
 // Jedna akcja dla strony i multimediów — bez osobnego „Pobierz multimedia”; ponowne pobranie czeka w „⋯”, gdy główną akcją jest wznowienie.
 expect(container.querySelector(".stage-actions .more-menu")?.textContent).toContain("Pobierz stronę ponownie");expect(container.textContent).not.toContain("Pobierz multimedia");
});
it("keeps actual missing media visible even when the only other problem is the preview",async()=>{
 const result={source_mode:"download_v1",assets:[],missing_assets:[],rendered_media_missing:["Nie pobrano filmu produktu."],render_error:"Render unavailable",missing_requirements:["Nie przygotowano rzeczywistego podglądu sklepu."]};
 await mount("store",[{key:"store",status:"partial",session_id:"store1",result}]);
 expect(container.textContent).toContain("Częściowy wynik");expect(container.querySelector('[role="alert"]')?.textContent).toContain("Nie pobrano wszystkich materiałów");expect(container.querySelector('[role="alert"]')?.textContent).not.toContain("Podgląd sklepu nie jest jeszcze gotowy");expect(container.textContent).toContain("Wznów z zapisanych danych");
});
it("displays already downloaded media while the store preview is still rendering",async()=>{
 const photo={id:"product-photo",name:"product.jpg",mime_type:"image/jpeg",size_bytes:90000,kind:"source",stage:"store",url:"/api/assets/product-photo"};
 await mount("store",[{key:"store",status:"running",session_id:"store1",result:{assets:[{asset_id:photo.id}],media_download:{status:"completed",missing:[]}}}],[photo]);
 expect(container.querySelector(".store-merged-media .media-grid img")?.getAttribute("src")).toBe(photo.url);expect(container.textContent).toContain("W trakcie");expect(container.querySelector('[role="alert"]')).toBeNull();
 expect(container.querySelector(".store-merged-preview")?.textContent).toContain("Przygotowywanie podglądu sklepu");
});
it("shows the rendered store preview and its media side by side in one tab",async()=>{
 const photo={id:"p",name:"product.jpg",mime_type:"image/jpeg",size_bytes:90000,kind:"source",stage:"store",url:"/api/assets/p"};
 const film={id:"f",name:"demo.mp4",mime_type:"video/mp4",size_bytes:2_000_000,kind:"source",stage:"store",url:"/api/assets/f"};
 const render={id:"r",name:"render.png",mime_type:"image/png",kind:"source",stage:"store",url:"/api/assets/r",metadata:{purpose:"store_render_preview"}};
 await mount("store",[{key:"store",status:"completed",session_id:"store1",result:{store_url:product.landing_page,rendered_preview_asset_id:"r",assets:[photo,film,render].map(a=>({asset_id:a.id}))}}],[photo,film,render]);
 expect(container.querySelector(".store-merged-preview .visual-store-render img")?.getAttribute("src")).toBe("/api/assets/r");
 expect(container.querySelector(".store-merged-media img")?.getAttribute("src")).toBe("/api/assets/p");
 expect(container.querySelectorAll(".store-merged-media .media-play")).toHaveLength(1);
 expect(container.querySelector(".store-merged-media video")).toBeNull();
 expect(container.querySelector(".pane-main")?.classList.contains("pane-fill")).toBe(true);
 expect(container.querySelector(".stage-head h2")?.textContent).toBe("Sklep konkurencji");
 expect(container.querySelector('[role="alert"]')).toBeNull();
});
it("own product without a competitor store: product photos stand apart and the store asks for its address",async()=>{
 const photo={id:"m",name:"zdjecie.jpg",mime_type:"image/jpeg",size_bytes:90000,kind:"source",stage:"store",url:"/api/assets/m",metadata:{manual_upload:true}};
 const own={...product,landing_page:"https://www.aliexpress.com/item/1.html",brand_name:null,ad:{manual:true,brand:{id:null,name:null,query:null}}};
 await mount("store",[{key:"store",status:"completed",session_id:"store1",result:{source_mode:"manual_v1",url:"https://www.aliexpress.com/item/1.html",assets:[{asset_id:"m"}]}}],[photo],sourceResult,{},own);
 expect(container.querySelector(".store-merged-preview")).toBeNull();
 expect(container.querySelector(".store-merged-media")?.textContent).toContain("Zdjęcia produktu · 1");
 expect(container.querySelector(".store-merged-media img")?.getAttribute("src")).toBe("/api/assets/m");
 // Oferta AliExpress to dostawca, nie sklep konkurencji. Brak sklepu nie otwiera sam edycji.
 expect(container.querySelector('a[href="https://www.aliexpress.com/item/1.html"]')).toBeNull();
 expect(container.querySelector(".competitor-card .identity-form")).toBeNull();
 await act(async()=>{container.querySelector<HTMLButtonElement>('button[aria-label="Uzupełnij: sklep"]')!.click();});
 expect(container.querySelector(".competitor-card .identity-form input")?.getAttribute("placeholder")).toContain("sklep.com");
});
it("own product with the competitor store: page preview, page media and our product photos are separate",async()=>{
 const upload={id:"u",name:"moje.jpg",mime_type:"image/jpeg",size_bytes:90000,kind:"source",url:"/api/assets/u",metadata:{manual_upload:true}};
 const page={id:"s",name:"robe.jpg",mime_type:"image/jpeg",size_bytes:90000,kind:"source",url:"/api/assets/s"};
 const render={id:"r",name:"render.png",mime_type:"image/png",kind:"source",url:"/api/assets/r",metadata:{purpose:"store_render_preview"}};
 const own={...product,landing_page:"https://www.aliexpress.com/item/1.html",brand_name:"https://cosyrobe.example",ad:{manual:true,brand:{id:null,name:"https://cosyrobe.example",query:"https://cosyrobe.example"}}};
 await mount("store",[{key:"store",status:"completed",session_id:"store1",result:{source_mode:"manual_v1",store_url:"https://cosyrobe.example/",rendered_preview_asset_id:"r",assets:[{asset_id:"u",origin:"operator"},{asset_id:"s",origin:"store"}]}}],[upload,page,render],sourceResult,{},own);
 expect(container.querySelector(".store-merged-preview img")?.getAttribute("src")).toBe("/api/assets/r");
 const labels=[...container.querySelectorAll(".store-merged-media .pane-label")].map(l=>l.textContent);
 expect(labels).toEqual(["Ze strony konkurencji · 1","Zdjęcia produktu · 1"]);
 // Adres zapisany kiedyś jako „marka” jest sklepem, nie nazwą marki.
 expect(container.querySelector(".competitor-card")?.textContent).toContain("cosyrobe.example");
 expect([...container.querySelectorAll(".identity-row")].find(r=>r.querySelector("dt")?.textContent==="Marka")?.textContent).toContain("brak");
});
it("redirects the old #/…/competitor-media address to the merged store tab",async()=>{
 const onTab=vi.fn();
 vi.spyOn(globalThis,"fetch").mockImplementation(input=>String(input).includes("/sessions/")?respond({session:{id:"store1",stage:"store",status:"completed",result:{assets:[]},created_at:"2026-10-12"},calls:[],assets:[]})
  :respond({product,stages:[{key:"store",status:"completed",session_id:"store1",result:{assets:[]}}],sessions:[],assets:[]}));
 await act(async()=>{root.render(<ProductWorkspace id="p1" initialTab="competitor-media" onBack={()=>{}} onTab={onTab} />);await new Promise(resolve=>setTimeout(resolve,0));});
 expect(onTab).toHaveBeenCalledWith("store");
 expect(container.querySelector('nav button[aria-current="page"]')?.textContent).toBe("Sklep");
 expect(container.querySelector(".store-merged")).toBeTruthy();
 expect([...container.querySelectorAll("nav button")].some(button=>/Multimedia/.test(button.textContent??""))).toBe(false);
});

it("reklamy konkurencji bez wyboru źródeł i bez ściany opisów: jedna akcja szuka kompleksowo — GetHookd i internet",async()=>{
 await mount("ads");
 expect(container.querySelectorAll('.source-options input[type="checkbox"]')).toHaveLength(0);
 expect(container.textContent).not.toContain('Zwykle 10–30 minut');
 expect(container.querySelector('.stage-summary')?.textContent).toBe('Pobrane: 1 film');
 const start=[...container.querySelectorAll('button')].find(b=>b.textContent==='Szukaj ponownie')!;
 await act(async()=>{start.click();await new Promise(r=>setTimeout(r,0));});
 const post=vi.mocked(globalThis.fetch).mock.calls.find(([u,init])=>String(u).includes('/stages/ads/start')&&init?.method==='POST');
 expect(post).toBeTruthy();expect(JSON.parse(post![1]!.body as string)).toMatchObject({ads_gethookd:true,ads_internet:true});
});
// Przy samych linkach jedna notka z przyczyną i jedną akcją; linki rozwinięte w treści, bez pustej ramki,
// bez drugiego podsumowania i bez „Odbierz pobrane pliki”, gdy nie ma czego odebrać.
it("same linki nie udają filmów: jedna notka z jedną akcją pobrania, linki rozwinięte, bez pustej ramki i powtórzeń",async()=>{
 const items=[{url:'https://www.instagram.com/reel/ABC/',title:'Pokaz szlafroka',platform:'instagram',media_asset_ids:[],paid_confirmed:false,missing:'Odtwarzacz używa blob; narzędzie pobierania nie obsługuje takich adresów.',metrics:{views:2500000,likes:null}},
  {url:'https://www.tiktok.com/@marka/video/1',title:'TikTok',platform:'tiktok',media_asset_ids:[],paid_confirmed:false,metrics:{views:null,likes:1200}}];
 await mount('ads',[],[],{ads:[],internet:{items,limitations:['Nie potwierdzono pełnej listy.']}});
 const list=container.querySelector('details.link-list') as HTMLDetailsElement;
 expect(list.open).toBe(true);
 expect(list.querySelector('summary')?.textContent).toBe('Same linki, bez pliku 2');
 expect(list.querySelector('a[href="https://www.instagram.com/reel/ABC/"]')).toBeTruthy();
 expect(list.textContent).toContain('2,5 mln wyśw.');
 expect(container.textContent).not.toContain('Emisja płatna niepotwierdzona');
 expect(container.textContent).not.toContain('narzędzie pobierania');
 expect(container.querySelector('video')).toBeNull();expect(container.querySelectorAll('.media-card')).toHaveLength(0);
 // Jedno miejsce: notka z tytułem i jedną akcją; bez drugiej linii stanu, pustej ramki, raportu i odbioru plików.
 expect(container.querySelector('.stage-summary')).toBeNull();
 expect(container.querySelector('.pane-main .visual-empty')).toBeNull();
 expect(container.textContent).not.toContain('Szczegóły szukania');
 expect(container.textContent).not.toContain('Odbierz pobrane pliki');
 const note=[...container.querySelectorAll('.status-note')].find(n=>n.textContent?.includes('2 linki, 0 pobranych plików'))!;
 expect(note.textContent).toContain('Nie potwierdzono pełnej listy.');
 expect(list.querySelector('button')).toBeNull();
 const download=[...note.querySelectorAll('button')].find(b=>b.textContent==='Pobierz pliki (2)')!;
 await act(async()=>{download.click();await new Promise(r=>setTimeout(r,0));});
 const post=vi.mocked(globalThis.fetch).mock.calls.find(([u,init])=>String(u).includes('/stages/ads/start')&&init?.method==='POST');
 expect(JSON.parse(post![1]!.body as string)).toMatchObject({ads_gethookd:false,ads_internet:true,internet_download:true,internet_links:'https://www.instagram.com/reel/ABC/\nhttps://www.tiktok.com/@marka/video/1'});
});
it("reklama GetHookd bez pobranego pliku jest linkiem, a nie kafelkiem obiecującym odtwarzanie",async()=>{
 await mount('ads',[],[],{ads:[{id:7,title:'Reklama bez pliku',share_url:'https://app.gethookd.ai/share/ad/7',media_url:'https://cdn.example/7.mp4',media_type:'video',media_asset_ids:[]}]});
 expect(container.querySelectorAll('.media-card')).toHaveLength(0);
 expect(container.querySelector('details.link-list a[href="https://app.gethookd.ai/share/ad/7"]')).toBeTruthy();
 expect(container.querySelector('a[href="https://cdn.example/7.mp4"]')).toBeNull();
});
it("nie pasuje do produktu: reklama znika z pobranych i wraca przez „Przywróć”",async()=>{
 await mount('ads',[],[],{...sourceResult,excluded_ads:[{id:99,media_asset_ids:['source1'],share_url:'https://app.gethookd.ai/share/ad/99'}]});
 const card=container.querySelector('.media-card')!;
 const exclude=[...card.querySelectorAll('button')].find(b=>b.textContent==='Nie pasuje do produktu')!;
 await act(async()=>{exclude.click();await new Promise(r=>setTimeout(r,0));});
 let post=vi.mocked(globalThis.fetch).mock.calls.find(([u,init])=>String(u).endsWith('/competitor/exclude')&&init?.method==='POST');
 expect(JSON.parse(post![1]!.body as string)).toEqual({ad_id:'42',excluded:true});
 const rejected=[...container.querySelectorAll('details.link-list')].find(d=>d.querySelector('summary')?.textContent?.startsWith('Nie pasują do produktu'))!;
 expect(rejected.querySelector('summary')?.textContent).toBe('Nie pasują do produktu 1');
 vi.mocked(globalThis.fetch).mockClear();
 const restore=[...rejected.querySelectorAll('button')].find(b=>b.textContent==='Przywróć')!;
 await act(async()=>{restore.click();await new Promise(r=>setTimeout(r,0));});
 post=vi.mocked(globalThis.fetch).mock.calls.find(([u,init])=>String(u).endsWith('/competitor/exclude')&&init?.method==='POST');
 expect(JSON.parse(post![1]!.body as string)).toEqual({ad_id:'99',excluded:false});
});
it("marki, której nie ma w GetHookd, nie zastępują przypadkowe podpowiedzi; „Wznów” nie udaje naprawy",async()=>{
 const own={...product,landing_page:"https://www.aliexpress.com/item/1.html",brand_name:null,ad:{manual:true,brand:{id:null,name:null,query:"cosy robe"}}};
 await mount('ads',[],[],{ads:[],brand_query:'cosy robe',brand_candidates:[],unmatched_brand_query:'cosy robe',missing_requirements:['Brak ads.']},{status:'partial',can_resume:true},own);
 expect(container.querySelector('[role="alert"]')?.textContent).toContain('W GetHookd nie ma marki „cosy robe”');
 expect(container.querySelector('.brand-choice')).toBeNull();
 expect([...container.querySelectorAll('button')].some(b=>b.textContent==='Wznów z zapisanych danych')).toBe(false);
 // Marka wpisana przez operatorkę zostaje marką; sklep i profil to jawne braki do uzupełnienia.
 const rows=[...container.querySelectorAll('.identity-row')].map(r=>r.textContent);
 expect(rows[0]).toContain('cosy robe');expect(rows[1]).toContain('brak');expect(rows[2]).toContain('brak');
});
it("jedna główna akcja: przerwana praca ma „Wznów”, a „Szukaj od nowa” i „Usuń ten błąd” czekają w „⋯”",async()=>{
 await mount('ads',[],[],sourceResult,{status:'failed',can_resume:true,error:'Odpowiedź AI urwała się'});
 const row=container.querySelector('.stage-actions')!;
 const visible=[...row.children].filter(el=>el.tagName==='BUTTON').map(b=>b.textContent);
 expect(visible).toEqual(['Wznów z zapisanych danych']);
 expect([...row.querySelectorAll('.more-menu button')].map(b=>b.textContent)).toEqual(['Szukaj ponownie','Usuń ten błąd']);
});
it("nagłówek mówi o pochodzeniu produktu, a nie miesza go z konkurentem",async()=>{
 await mount('ads');
 const meta=container.querySelector('.product-bar-title p')?.textContent;
 expect(meta).toBe('Z GetHookd');
 expect(container.querySelector('.competitor-card')?.textContent).toContain('Konkurent');
});
// Podgrzewany szlafrok: ostatnia sesja GetHookd „partial” bez marki, a obok 4 pobrane filmy ze sklepu
// i 96 linków. Wynik jak z getStages (settleAds): brak marki dotyczy tylko GetHookd, linki pobierają się kolejnymi paczkami.
const robe = { ...product, brand_name: "https://cosyrobe.example", landing_page: "https://www.aliexpress.com/item/1005090000000008.html", ad: { manual: true, brand: { id: null, name: "https://cosyrobe.example", query: "https://cosyrobe.example" } } };
const robeFiles = [1, 2, 3, 4].map(n => ({ id: `store-film-${n}`, name: `cosyrobe-store-${n}.webm`, mime_type: "video/webm", kind: "source", stage: "ads", session_id: "web1", url: `/api/assets/store-film-${n}` }));
const robeLinks = (tried: string[] = []) => [
  ...Array.from({ length: 13 }, (_, i) => ({ url: `https://www.instagram.com/reel/IG${i}/`, platform: "instagram", title: `Rolka ${i}`, media_asset_ids: [], metrics: { views: null }, missing: "Nie pobrano; próba dla rolki tego konta zwróciła nieobsługiwany blob." })),
  ...Array.from({ length: 83 }, (_, i) => ({ url: `https://www.tiktok.com/@cosyrobe.demo83/video/${1000 + i}`, platform: "tiktok", title: `TikTok ${i}`, media_asset_ids: [], metrics: { views: 1000 - i }, missing: "Nie otwarto pełnego filmu; brak zweryfikowanego adresu oryginału." })),
].map(item => tried.includes(item.url) ? { ...item, missing: "Strona logowania.", missing_code: "login_required", download: { attempts: 1, at: "2026-10-30T19:00:00Z", session: "dl1", ok: false } } : item);
const robeAds = (tried: string[] = []) => ({ source_mode: "download_v1", brand_query: "https://cosyrobe.example", brand_candidates: [], missing_requirements: [], gethookd_missing: "W GetHookd nie ma marki „cosyrobe.example”.",
  summary: "Znaleziono 100 materiałów. Do aplikacji odebrano 4 plików; pozostałe dostępne jako linki.",
  ads: robeFiles.map((file, n) => ({ id: `internet-${n}`, source: "internet", platform: "store", title: "Film ze sklepu", share_url: `https://cosyrobe.example/cdn/shop/files/pc-reel-${n}.webm`, media_type: "video", media_asset_ids: [file.id], paid_confirmed: false })),
  internet: { items: [...robeFiles.map((file, n) => ({ url: `https://cosyrobe.example/cdn/shop/files/pc-reel-${n}.webm`, platform: "store", media_asset_ids: [file.id] })), ...robeLinks(tried)] } });
const legacyGethookd = { status: "partial", auto_recovery: { klasa: "permanent", komunikat: "Wpisz albo wybierz markę konkurencji w zakładce „Reklamy konkurencji”." },
  result: { summary: "Nie znaleziono marki o tej nazwie.", ads: [], missing_requirements: ["Nie znaleziono reklam marki o tej nazwie. Wpisz dokładną nazwę albo adres sklepu.", "Brak ads."] } };
it("szlafrok: pobrane filmy i brak marki w GetHookd — bez „Nie znaleziono reklam”, notka tylko o GetHookd, płatna emisja niepotwierdzona", async () => {
  await mount("ads", [], robeFiles, robeAds(), legacyGethookd, robe);
  expect(container.querySelectorAll(".media-card")).toHaveLength(4);
  expect(container.querySelector(".stage-summary")?.textContent).toBe("Pobrane: 4 filmy · 96 linków bez pliku · W GetHookd nie ma marki „cosyrobe.example”.");
  for (const text of ["Częściowy wynik", "Ten krok wymaga uwagi", "Wpisz albo wybierz markę", "Nie znaleziono reklam", "Brak ads", "płatna"]) expect(container.textContent).not.toContain(text);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect([...container.querySelectorAll("button")].some(b => b.textContent === "Wznów z zapisanych danych")).toBe(false);
});
it("szlafrok: „Pobierz pliki” bierze kolejne dziesiątki zamiast tej samej, a przy linku po próbie widać powód", async () => {
  await mount("ads", [], robeFiles, robeAds(), legacyGethookd, robe);
  const list = [...container.querySelectorAll("details.link-list")].find(d => d.querySelector("summary")?.textContent?.startsWith("Same linki"))!;
  expect(list.querySelector("summary")?.textContent).toBe("Same linki, bez pliku 96");
  expect(list.querySelectorAll(".link-failure")).toHaveLength(0);
  const first = [...list.querySelectorAll("button")].find(b => b.textContent === "Pobierz pliki (10)")!;
  await act(async () => { first.click(); await new Promise(r => setTimeout(r, 0)); });
  const sent = (call?: any[]) => String(JSON.parse(call![1]!.body as string).internet_links).split("\n");
  const firstBatch = sent(vi.mocked(globalThis.fetch).mock.calls.find(([u, init]) => String(u).includes("/stages/ads/start") && init?.method === "POST"));
  expect(firstBatch).toEqual(Array.from({ length: 10 }, (_, i) => `https://www.instagram.com/reel/IG${i}/`));
  await act(async () => root.unmount()); root = createRoot(container); vi.restoreAllMocks();
  // Po próbie (zapis download przy linkach): kolejna paczka to następne linki, a przy spróbowanych — powód.
  await mount("ads", [], robeFiles, robeAds(firstBatch), legacyGethookd, robe);
  const after = [...container.querySelectorAll("details.link-list")].find(d => d.querySelector("summary")?.textContent?.startsWith("Same linki"))!;
  expect([...after.querySelectorAll(".link-failure")].map(n => n.textContent)).toEqual(Array(10).fill("wymaga logowania"));
  const next = [...after.querySelectorAll("button")].find(b => b.textContent === "Pobierz pliki (10)")!;
  await act(async () => { next.click(); await new Promise(r => setTimeout(r, 0)); });
  const secondBatch = sent(vi.mocked(globalThis.fetch).mock.calls.find(([u, init]) => String(u).includes("/stages/ads/start") && init?.method === "POST"));
  expect(secondBatch.filter(url => firstBatch.includes(url))).toEqual([]);
  expect(secondBatch.slice(0, 3)).toEqual(["https://www.instagram.com/reel/IG10/", "https://www.instagram.com/reel/IG11/", "https://www.instagram.com/reel/IG12/"]);
});
it("szlafrok: sklep konkurencji znany, a etap ma tylko zdjęcia AliExpress — nie „Gotowe”, tylko „Strona niepobrana” i zwykłe pobranie strony", async () => {
  const photos = [1, 2].map(n => ({ id: `ali-${n}`, name: `ali-${n}.jpg`, mime_type: "image/jpeg", kind: "source", stage: "store", session_id: "store1", url: `/api/assets/ali-${n}` }));
  const own = { source_mode: "manual_v1", summary: "Pobrano dane i zdjęcia oferty AliExpress.", url: "https://www.aliexpress.com/item/1005090000000008.html", missing_requirements: [],
    assets: photos.map(p => ({ asset_id: p.id, source_asset_id: p.id, mime_type: p.mime_type, name: p.name, origin: "aliexpress" })) };
  await mount("store", [{ key: "store", status: "completed", session_id: "store1", result: own }], photos, sourceResult, {}, robe);
  const head = container.querySelector(".stage-head")!;
  expect(head.textContent).toContain("Strona niepobrana");
  expect(head.textContent).not.toContain("Gotowe");
  expect(container.querySelector(".stage-summary")?.textContent).toBe("Strona sklepu niepobrana · zdjęcia produktu: 2");
  expect(container.textContent).toContain("Strony sklepu jeszcze nie pobrano");
  expect(container.textContent).not.toContain("Strona nie ma zapisanych zdjęć produktu.");
  expect(container.querySelector('nav button[aria-label="Sklep konkurencji"]')?.getAttribute("title")).toBe("Sklep konkurencji: strona sklepu niepobrana");
  const start = [...container.querySelectorAll("button")].find(b => b.textContent === "Pobierz stronę sklepu")!;
  await act(async () => { start.click(); await new Promise(r => setTimeout(r, 0)); });
  expect(vi.mocked(globalThis.fetch).mock.calls.some(([u, init]) => String(u).endsWith("/stages/store/start") && init?.method === "POST")).toBe(true);
  // Pobrana strona główna bez podglądu: uczciwie „Bez podglądu”, a nie „Gotowe”.
  await act(async () => root.unmount()); root = createRoot(container); vi.restoreAllMocks();
  const page = { ...own, store_url: "https://cosyrobe.example/", snapshot_asset_id: "snap", render_error: "Nie przygotowano renderu strony." };
  await mount("store", [{ key: "store", status: "completed", session_id: "store1", result: page }], photos, sourceResult, {}, robe);
  expect(container.querySelector(".stage-head")?.textContent).toContain("Bez podglądu");
  expect(container.textContent).toContain("Podgląd sklepu nie jest gotowy.");
  expect([...container.querySelectorAll("button")].some(b => b.textContent === "Pobierz stronę ponownie")).toBe(true);
});
