// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { researchState } from "./components/common";
import { BrandView } from "./components/research-brand";
import { brandChangeText } from "./components/visual-product-workspace";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const product = { id: "p1", name: "Lampka", brand_name: "Blask", landing_page: "https://shop.example/p" };
const palette = (primary: string) => ({ primary, secondary: "#334455", accent: "#C9A227", bg: "#FAF7F0", text: "#1A1A1A", light: "#F0EEE8", dark: "#111111" });
const brandResult = {
  brand_flow: "research_v2", name: "Lampio", slogan: "Spokojne noce", tagline: "Spokojne noce", positioning: "Dla rodziców.", tone: "ciepły",
  palette: palette("#1F3A5F"), colors: [{ role: "primary", hex: "#1F3A5F" }], typography: { headings: { family: "Fraunces", weight: 600 }, body: { family: "Inter", weight: 400 } },
  research_basis: ["dziecko nie śpi → obietnica spokoju"], chosen_direction: 1, chosen_reason: "Najlepiej odpowiada na strach.",
  logo_mark_asset_id: "m2", logo_asset_id: "full", logo_style: "geometryczny",
  logo_candidates: [{ asset_id: "m1", style: "geometryczny", publication_ready: true }, { asset_id: "m2", style: "geometryczny", publication_ready: true }, { asset_id: "m3", style: "monogram", publication_ready: false }],
  directions: [{ name: "Nocka", slogan: "Noc bez strachu", positioning: "A", palette: palette("#223344") }, { name: "Lampio" }, { name: "Sowa", slogan: "Mądry sen", positioning: "C", palette: palette("#2E4A3F") }],
  approval: { status: "pending" },
};
const logo = (id: string) => ({ id, kind: "generated", mime_type: "image/png", url: `/api/assets/${id}`, metadata: { purpose: "logo" } });
const SUPPLIER = { key: "supplier", status: "completed", session_id: "sup1", result: { selected_product: { ready: true } } };
async function mount(tab: string, stages: any[], session: any = null, assets: any[] = [], sessionAssets: any[] = []) {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: sessionAssets });
    if (url.includes("/start") || url.includes("/approve")) return Response.json({ id: "new", created: true });
    // Produkt z AliExpress jest gotowy — „Nasze” etapy czekają na niego (osobny test niżej).
    return Response.json({ product, stages: stages.some(stage => stage.key === "supplier") ? stages : [SUPPLIER, ...stages], sessions: session ? [session] : [], assets });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab={tab} onBack={() => {}} />); await new Promise(resolve => setTimeout(resolve, 0)); });
  return transport;
}
const button = (label: string) => [...container.querySelectorAll("button")].find(item => item.textContent?.trim().endsWith(label))!;
const posts = (transport: any) => transport.mock.calls.filter(([, init]: any) => init?.method === "POST").map(([url, init]: any) => [String(url), JSON.parse(init.body)]);
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("„Zrób research” rusza tylko po kliknięciu i prosi o markę po researchu; zakładka nazywa się „Research”", async () => {
  const transport = await mount("research", []);
  expect(posts(transport)).toHaveLength(0);
  expect(container.textContent).toContain("Brak researchu. Po nim AI przygotuje markę do zatwierdzenia.");
  // Marka powstaje w następnym kroku — nigdzie „Research i marka”.
  expect(container.querySelector(".stage-head h2")?.textContent).toBe("Research");
  expect(container.querySelector('nav button[aria-label="Research"]')).toBeTruthy();
  expect(container.textContent).not.toContain("Research i marka");
  await act(async () => button("Zrób research").click());
  const [[url, body]] = posts(transport);
  expect(url).toBe("/api/products/p1/stages/research/start");
  expect(body).toMatchObject({ then_brand: true });
  expect(body.request_id).toMatch(/^[0-9a-f-]{36}$/);
});

it("pokazuje postęp researchu i gotowe dokumenty", async () => {
  await mount("research", [{ key: "research", status: "running", session_id: "r1" }], { id: "r1", stage: "research", status: "running", step: 5, message: "Research 5/11: Pogłębiony research rynku" });
  expect(container.textContent).toContain("Research 5/11: Pogłębiony research rynku");
  expect(container.querySelectorAll('.research-steps li[data-state="done"]')).toHaveLength(4);
  expect(container.querySelector('.research-steps li[data-state="active"]')?.textContent).toContain("Pogłębiony research rynku");
});

it("nowy research pokazuje jeden przebieg badania zamiast jedenastu tur", async () => {
  await mount("research",[{key:"research",status:"running",session_id:"r1"}],{id:"r1",stage:"research",status:"running",step:2,message:"Research 2/3: Badanie rynku i przygotowanie dokumentów",input:{options:{research_flow:"single_v2"}}});
  expect(container.querySelectorAll(".research-steps li")).toHaveLength(3);
  expect(container.querySelector('.research-steps li[data-state="active"]')?.textContent).toContain("Badanie rynku i przygotowanie dokumentów");
  expect(container.textContent).not.toContain("Metodyka researchu");expect(container.textContent).not.toContain("Zasady przekonań");
});

it("marka bez researchu: przycisk nieaktywny i jasna wskazówka", async () => {
  await mount("brand", []);
  expect(container.textContent).toContain("Marka powstaje z researchu");
  expect(button("Stwórz markę z researchu").disabled).toBe(true);
});

it("marka czeka na zatwierdzenie: „Zatwierdź” zatwierdza tę wersję", async () => {
  const transport = await mount("brand", [{ key: "research", status: "completed", session_id: "r1", result: { documents: {} } }, { key: "brand", status: "completed", session_id: "b1", result: brandResult }],
    { id: "b1", stage: "brand", status: "completed", result: brandResult }, [logo("m1"), logo("m2"), logo("m3"), logo("full")]);
  // Jeden stan w nagłówku etapu i „Zatwierdź markę” jako główna akcja; nowa wersja marki w „⋯”.
  expect(container.querySelector(".stage-head")?.textContent).toContain("Do zatwierdzenia");
  expect(container.querySelector(".brand-approval")).toBeNull();
  expect([...container.querySelectorAll(".more-menu-item")].map(b => b.textContent)).toContain("Wygeneruj nową wersję");
  // Marka sprzed zestawów: obecne logo i jego warianty w tej samej siatce co zestawy.
  expect([...container.querySelectorAll(".brand-v2 .brand-set img")].map(img => img.getAttribute("src"))).toEqual(["/api/assets/full", "/api/assets/m1", "/api/assets/m3"]);
  expect(container.querySelector(".brand-set[data-current]")?.textContent).toContain("Obecne");
  expect(container.textContent).toContain("Najlepiej odpowiada na strach.");
  await act(async () => button("Zatwierdź markę").click());
  expect(posts(transport)).toEqual([["/api/products/p1/brand/approve", { session_id: "b1" }]]);
});

it("więcej opcji: inny kierunek, inne logo z siatki albo uwaga do jednej części", async () => {
  const transport = await mount("brand", [{ key: "research", status: "completed", session_id: "r1", result: { documents: {} } }, { key: "brand", status: "completed", session_id: "b1", result: brandResult }],
    { id: "b1", stage: "brand", status: "completed", result: brandResult }, [logo("m1"), logo("m2"), logo("m3"), logo("full")]);
  expect(button("Zmień")).toBeUndefined();
  expect([...container.querySelectorAll(".brand-option strong")].map(item => item.textContent)).toEqual(["Nocka", "Sowa"]);
  expect(container.querySelectorAll(".brand-set img")).toHaveLength(3);
  await act(async () => [...container.querySelectorAll("button")].filter(item => item.textContent === "Wybierz ten kierunek")[1].click());
  await act(async () => [...container.querySelectorAll(".brand-set button")].filter(item => item.textContent === "Wybierz")[1].dispatchEvent(new MouseEvent("click", { bubbles: true })));
  // Jedna poprawka z wyborem części (ten sam przycisk z listą co filtry) — tryb „Popraw” panelu zmiany marki.
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>(".brand-studio > .segmented button")].find(b => b.textContent === "Popraw")!.click());
  const textarea = container.querySelector(".brand-fix textarea") as HTMLTextAreaElement;
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>(".brand-fix .filter-option")].find(o => o.textContent === "Kolory")!.click());
  expect(container.querySelector(".brand-fix .filter-menu summary")?.textContent).toBe("Kolory");
  await act(async () => { const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!; setter.call(textarea, "cieplejsze kolory"); textarea.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => (container.querySelector(".brand-fix button[type=submit]") as HTMLButtonElement).click());
  const changes = posts(transport).map(([url, body]: any) => { expect(url).toBe("/api/products/p1/stages/brand/start"); expect(body.from_session).toBe("b1"); return body.change; });
  expect(changes).toEqual([{ kind: "direction", index: 2 }, { kind: "logo", asset_id: "m3" }, { kind: "remark", part: "kolory", text: "cieplejsze kolory" }]);
});

it("logo i paleta: warianty są dostępne od razu, bez kierunków i dodatkowej tożsamości", async () => {
  const visual={...brandResult,brand_scope:"visual_v1",directions:undefined,slogan:undefined,positioning:undefined,tone:undefined,chosen_reason:undefined,logo_asset_id:"m1",logo_mark_asset_id:"m1"};
  await mount("brand",[{key:"research",status:"completed",session_id:"r1",result:{documents:{}}},{key:"brand",status:"completed",session_id:"b1",result:visual}],{id:"b1",stage:"brand",status:"completed",result:visual},[logo("m1"),logo("m2"),logo("m3")]);
  expect(container.querySelectorAll(".brand-set img")).toHaveLength(3);
  expect(container.textContent).not.toContain("Dlaczego ten kierunek");expect(container.textContent).not.toContain("Kroje:");
  expect(button("Generuj nowe logo i kolory")).toBeDefined();
  await act(async () => button("Popraw").click());
  expect(container.textContent).toContain("Całość — nazwa i zestawy");expect(container.textContent).not.toContain("nowe kierunki");
});

it("karta produktu: stan researchu i marki", () => {
  expect(researchState({ stages: [] })).toBeNull();
  expect(researchState({ stages: [{ key: "research", status: "running" }] })?.label).toBe("Research trwa");
  expect(researchState({ stages: [{ key: "research", status: "completed" }, { key: "brand", status: "running" }] })?.label).toBe("Marka powstaje");
  expect(researchState({ stages: [{ key: "research", status: "completed" }, { key: "brand", status: "completed", result: { approval: { status: "pending" } } }] })?.label).toBe("Marka czeka na zatwierdzenie");
  expect(researchState({ stages: [{ key: "research", status: "completed" }, { key: "brand", status: "completed", result: { approval: { status: "approved" } } }] })?.label).toBe("Marka zatwierdzona");
  expect(researchState({ stages: [{ key: "research", status: "interrupted" }] })?.label).toBe("Research wymaga uwagi");
});

const copyResult = { creative_flow: "copy_v1", summary: "Skopiowano 1 z 1", creatives: [{ source_ad_id: 2, format: "4:5", asset_id: "copy2", source_image_asset_id: "ad2", corrected: true, angle: "Kąpiel bez walki",
  review: { publication_ready: false, issues: ["Napis ma literówkę"] }, analysis: { co_sie_dzieje: "Kobieta myje psa", hook: "Pies pachnie", nie_przenosimy: ["Opinia 4.9/5"] },
  copy_pl: { headline: "Spokojna kąpiel", primary_text: "Psy kochają nasz prysznic." } }], skipped: [{ source_ad_id: 1, reason: "Film — na razie kopiujemy tylko reklamy zdjęciowe." }] };

// Kopie jak „Własne”: na pierwszym planie nasza kreacja, jeden stan, wzór konkurencji i uwagi na żądanie.
it("kopie reklam: nasza kreacja na wierzchu, „Do oceny”, wzór i uwagi na żądanie, analiza i tekst do Meta, pominięte", async () => {
  await mount("creatives", [{ key: "ads", status: "completed", session_id: "a1", result: { ads: [{ id: 2 }, { id: 1 }] } }, { key: "brand", status: "completed", session_id: "b1", result: { ...brandResult, approval: { status: "approved" } } }, { key: "creatives", status: "partial", session_id: "c1", result: copyResult }],
    { id: "c1", stage: "creatives", status: "partial", result: copyResult, input: { options: { creative_flow: "copy_v1" } } });
  expect(container.textContent).toContain("Nasze reklamy (1)");
  const tile = container.querySelector(".copy-tile")!;
  expect([...tile.querySelectorAll("img")].map(img => img.getAttribute("src"))).toEqual(["/api/assets/copy2"]);
  expect(tile.querySelector(".own-badge")?.textContent).toBe("Do oceny");
  // Czeka tylko ocena człowieka: stan etapu „Do oceny”, bez „Wznów” i bez notki o niekompletnym etapie.
  expect(container.querySelector(".stage-head")?.textContent).toContain("Do oceny");
  expect(button("Wznów z zapisanych danych")).toBeUndefined();
  expect(container.textContent).not.toContain("nie jest jeszcze kompletny");
  expect(container.textContent).not.toContain("Napis ma literówkę");
  // Bez „oczka” i rozwijanych bloków pod kafelkiem: nazwane akcje, szczegóły w oknie nad galerią.
  expect(tile.querySelector('button[aria-label^="Zobacz wzór"], details.copy-details')).toBeNull();
  expect([...tile.querySelectorAll("button")].map(b => b.textContent)).toEqual(expect.arrayContaining(["Oceń", "Wzór i tekst"]));
  await act(async () => { [...tile.querySelectorAll("button")].find(b => b.textContent === "Oceń")!.click(); });
  const box = document.querySelector('[role="dialog"]')!;
  expect([...box.querySelectorAll(".copy-compare img")].map(img => img.getAttribute("src"))).toEqual(["/api/assets/copy2", "/api/assets/ad2"]);
  expect(box.querySelector('[aria-label="Uwagi AI"]')?.textContent).toContain("Napis ma literówkę");
  expect([...box.querySelectorAll("button")].some(b => b.textContent === "Przyjmij mimo uwag")).toBe(true);
  expect(box.textContent).toContain("Kobieta myje psa");
  expect(box.textContent).toContain("Opinia 4.9/5");
  expect(box.textContent).toContain("Psy kochają nasz prysznic.");
  await act(async () => { box.querySelector<HTMLButtonElement>('[aria-label="Zamknij"]')!.click(); });
  expect(container.querySelector(".copy-skipped")?.textContent).toContain("Reklama 1: Film");
  // Kolejne kopie: dopiero po zaznaczeniu reklam — wybór zwinięty pod gotowymi kopiami, reklama 2 ma już kopię.
  expect(button("Skopiuj wybrane (0)").disabled).toBe(true);
  const fold = container.querySelector<HTMLDetailsElement>(".copy-pick-fold")!;
  expect(fold.querySelector("summary")?.textContent).toBe("Skopiuj kolejne reklamy");
  expect([...fold.querySelectorAll(".copy-pick-meta")].map(m => m.textContent)).toEqual(["Zdjęcie · GetHookd · ma kopię", "Zdjęcie · GetHookd"]);
  await act(async () => { fold.querySelector<HTMLInputElement>('input[aria-label="Skopiuj reklamę 1"]')!.click(); });
  expect(button("Skopiuj wybrane (1)").disabled).toBe(false);
});

// Zatrzymana kopia z niewyczerpanym limitem: zamiast „Częściowy wynik”, rady „Zwiększ limit”, „1 powstaje” i plakietek
// „Powstaje…” naraz — „Wstrzymane”, „Wznów” i kafelek „Film wstrzymany”; menu „⋯” nie nachodzi na notkę.
it("kopie: wstrzymany film — jeden stan, bez fałszywej rady limitu; menu ⋯ z zakresem akcji", async () => {
  const blocker = "Generacja zablokowana przez stan sesji queued. remaining_budget_usd=40. MP4 i miks nie powstały.";
  const result = { creative_flow: "copy_v1", creatives: [], skipped: [], summary: "Kopie reklam: 0/1 (obrazy i filmy).", missing_requirements: [`Reklama 900000107: ${blocker}`] };
  const advice = { klasa: "permanent", powod: "", komunikat: "Wyczerpany limit kosztu etapu — kliknij „Zwiększ limit o 10 USD i wznów”." };
  const session = { id: "c1", stage: "creatives", status: "partial", result, input: { options: { creative_flow: "copy_v1", adCount: 1 } }, can_resume: true, can_extend_budget: false, auto_recovery: advice };
  const progress = [{ copy_job_id: "j1", source_ad_id: "900000107", source_asset_id: "src", status: "blocked", blocker, loading: false, output_asset_id: null, session: { status: "partial", message: "" },
    item: { copy_job_id: "j1", source_ad_id: "900000107", source_video_asset_id: "src", media_type: "video", format: "9:16", loading: false, stopped: true, blocker, asset_id: null } }];
  const stages = [SUPPLIER, { key: "ads", status: "completed", session_id: "a1", result: { creatives: [{ id: "900000107", media_type: "video", asset_id: "src" }] } },
    { key: "brand", status: "completed", session_id: "b1", result: { ...brandResult, approval: { status: "approved" } } }, { key: "creatives", status: "partial", session_id: "c1", result, auto_recovery: advice }];
  vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    if (url.endsWith("/copy-favorites")) return Response.json({ asset_ids: [] });
    return Response.json({ product, stages, sessions: [session], assets: [], copy_video_progress: progress });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="creatives" onBack={() => {}} />); for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  const side = container.querySelector(".pane-side")!;
  expect(side.querySelector(".stage-head")?.textContent).toContain("Wstrzymane");
  expect(container.textContent).not.toContain("Zwiększ limit");
  expect(container.textContent).not.toContain("nie jest jeszcze kompletny");
  expect(container.textContent).not.toContain("Powstaje");
  expect(container.querySelector('[aria-label="Kopia reklamy 900000107"] [role="status"]')?.textContent).toBe("Film wstrzymany");
  expect(button("Wznów z zapisanych danych")).toBeDefined();
  // Wariant nowych kopii stoi tylko przy starcie kopii — nie obok „Wznów”, które kończy zapisane zlecenie.
  expect(side.querySelector('[aria-label="Wariant produktu na kreacji"]')).toBeNull();
  const items = [...side.querySelectorAll(".more-menu-pop button")].map(b => b.textContent ?? "");
  expect(items).toContain("Usuń wstrzymane kopiowanie");
  expect(items.filter(t => t.startsWith("Skopiuj")).every(t => /^Skopiuj wybrane \(\d+\)$/.test(t))).toBe(true);
});

it("kopiowanie czeka na zatwierdzoną markę", async () => {
  await mount("creatives", [{ key: "brand", status: "completed", session_id: "b1", result: brandResult }]);
  const notes = [...container.querySelectorAll('.status-note[data-tone="info"]')].map(n => n.textContent);
  expect(notes).toContain("Najpierw zatwierdź markę w zakładce Marka.Potem wybierzesz tu reklamy konkurencji do skopiowania.");
  // Bez pobranych reklam konkurencji nie ma czego kopiować: zamiast przycisku — przejście do własnych kreacji.
  expect(notes.some(n => n?.startsWith("Nie ma reklam konkurencji do skopiowania"))).toBe(true);
  expect(button("Skopiuj reklamy konkurencji")).toBeUndefined();
  expect(researchState({ stages: [{ key: "brand", status: "completed", result: { approval: { status: "approved" } } }, { key: "creatives", status: "running" }] })?.label).toBe("Kopiowanie reklam trwa");
  const approved = { key: "brand", status: "completed", result: { approval: { status: "approved" } } };
  expect(researchState({ stages: [approved, { key: "creatives", status: "completed", result: { creative_flow: "copy_v1", creatives: [{}, {}] } }] } as any)?.label).toBe("Kopie reklam gotowe");
  expect(researchState({ stages: [approved, { key: "creatives", status: "partial", result: { creative_flow: "copy_v1", creatives: [{}] } }] } as any)?.label).toBe("Kopie reklam: 1 gotowe");
  // Zero kopii to nie „gotowe”; brak kredytów u dostawcy mówimy wprost.
  expect(researchState({ stages: [approved, { key: "creatives", status: "partial", result: { creative_flow: "copy_v1", creatives: [] } }] } as any)?.label).toBe("Kopie reklam: nie powstała żadna");
  expect(researchState({ stages: [approved, { key: "creatives", status: "partial", result: { creative_flow: "copy_v1", creatives: [], missing_requirements: ["Reklama 1: Out of credits in the selected workspace."] } }] } as any)).toEqual({ label: "Kopie reklam: brak kredytów Higgsfield", tone: "bad" });
});

const doneResearch = { summary: "Research gotowy", documents: { raport_asset_id: "d1", awatar_asset_id: "d2" }, key_facts: { audience: "Właściciele kotów" } };
it("gotowy research: nie ma przycisku „od nowa”, są dokumenty", async () => {
  await mount("research", [{ key: "research", status: "completed", session_id: "r1", result: doneResearch }], { id: "r1", stage: "research", status: "completed", result: doneResearch, can_resume: false });
  expect([...container.querySelectorAll("button")].some(b => /Research/.test(b.textContent ?? "") && /od nowa|i marka/.test(b.textContent ?? ""))).toBe(false);
  expect(container.textContent).toContain("Raport z researchu");
  expect(container.textContent).toContain("Właściciele kotów");
});
it("przypadkowa, zatrzymana powtórka: widać gotowy research, bez wznawiania i bez „od nowa”", async () => {
  await mount("research", [{ key: "research", status: "cancelled", session_id: "r2", completed_session_id: "r1", completed_result: doneResearch }], { id: "r2", stage: "research", status: "cancelled", can_resume: true });
  expect(container.textContent).toContain("Raport z researchu");
  expect([...container.querySelectorAll("button")].map(b => b.textContent)).not.toContain("Wznów z zapisanych danych");
  expect([...container.querySelectorAll("button")].some(b => /od nowa/.test(b.textContent ?? ""))).toBe(false);
  expect(researchState({ stages: [{ key: "research", status: "cancelled", completed_result: doneResearch }] })?.label).toBe("Research gotowy");
});

it.each(["queued", "running"])("nowa marka %s nie pokazuje starego logo produktu", async status => {
  const oldLogo={...logo("old-logo"),session_id:"old-brand"};
  const transport=await mount("brand",[{key:"research",status:"completed",result:{documents:{}}},{key:"brand",status,session_id:"new-brand",result:null,completed_result:brandResult}],{id:"new-brand",stage:"brand",status,result:null,input:{options:{new_version:true}}},[oldLogo]);
  expect(container.querySelectorAll(".visual-brand-logos img")).toHaveLength(0);
  expect(container.textContent).not.toContain("Logo jest zapisane");
  expect(container.textContent).toContain(status==="queued"?"Nowe warianty logo czekają":"Trwa przygotowywanie nowej marki");
  expect(posts(transport)).toHaveLength(0);
});

it("podczas generowania pokazuje wyłącznie logo zapisane przez bieżącą sesję", async () => {
  const currentLogo={...logo("new-logo"),session_id:"new-brand"};
  await mount("brand",[{key:"research",status:"completed",result:{documents:{}}},{key:"brand",status:"running",session_id:"new-brand",result:null}],{id:"new-brand",stage:"brand",status:"running",result:null},[{...logo("old-logo"),session_id:"old-brand"},currentLogo],[currentLogo]);
  expect([...container.querySelectorAll(".visual-brand-logos img")].map(img=>img.getAttribute("src"))).toEqual(["/api/assets/new-logo"]);
});

it("bez produktu z AliExpress „Nasze” czekają i odsyłają do zakładki AliExpress", async () => {
  await mount("research", [{ key: "supplier", status: "completed", result: { selected_product: null } }]);
  expect(container.textContent).toContain("Najpierw znajdź produkt na AliExpress");
  expect(container.textContent).not.toContain("Kliknij „Zrób research”");
  const start = [...container.querySelectorAll("button")].find(item => item.textContent?.trim() === "Zrób research")!;
  expect(start.disabled).toBe(true);
  await act(async () => { [...container.querySelectorAll("button")].find(item => item.textContent === "Przejdź do AliExpress")!.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(container.querySelector('nav button[aria-current="page"]')?.textContent).toBe("AliExpress");
  expect(container.textContent).not.toContain("Najpierw znajdź produkt na AliExpress");
});

it("„Popraw” w panelu zmiany marki wysyła uwagę do logo jednym kliknięciem", async () => {
  const changes: any[] = [];
  const result = { brand_scope: "visual_v1", name: "Chmurka", palette: { primary: "#B83A3A" }, logo_asset_id: "l1", logo_mark_asset_id: "l1", approval: { status: "pending" } };
  await act(async () => { root.render(<BrandView result={result} assets={new Map([["l1", { id: "l1", url: "/api/assets/l1" } as any]])} active={false} busy={false} onChange={change => changes.push(change)} />); });
  await act(async () => { [...container.querySelectorAll<HTMLButtonElement>(".brand-studio > .segmented button")].find(b => b.textContent === "Popraw")!.click(); });
  const form = container.querySelector(".brand-fix") as HTMLFormElement;
  expect(form.querySelector(".filter-menu summary")?.textContent).toBe("Logo");
  const input = form.querySelector("textarea") as HTMLTextAreaElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "zmień czerwony na zielony"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { (form.querySelector("button[type=submit]") as HTMLButtonElement).click(); });
  expect(changes).toEqual([{ kind: "remark", part: "logo", text: "zmień czerwony na zielony" }]);
});

it("przy poprawce logo panel mówi, że to tylko logo, a nie nowa marka", () => {
  expect(brandChangeText({ kind: "remark", part: "logo", text: "nazwa czarna" }, "running")).toBe("Trwa poprawka logo (1–2 minuty). Reszta marki zostaje bez zmian.");
  expect(brandChangeText(undefined, "running")).toBe("Trwa przygotowywanie nowej marki.");
  expect(brandChangeText({ kind: "names" })).toContain("propozycji nazwy");
});
