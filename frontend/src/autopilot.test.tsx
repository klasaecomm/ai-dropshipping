// @vitest-environment happy-dom
// Autopilot produktu (▶/■ „Start”, cała ścieżka): przycisk w nagłówku produktu i na karcie, etap w toku,
// decyzja, na którą czeka („Czeka na Ciebie: zatwierdź cenę”), powód zatrzymania i liczenie stanów na liście produktów.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductCatalogue } from "./App";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { autopilotPaused, inProgress, trackOf } from "./lib/pipeline";
import { confirmGeneration } from "./lib/generation";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); };
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); localStorage.clear(); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); document.querySelectorAll(".app-confirm").forEach(n => n.remove()); vi.restoreAllMocks(); });

const stage = (key: string, status: string, result?: any) => ({ key, status, result, session_id: `${key}-s` });
const ready = stage("supplier", "completed", { selected_product: { ready: true } });
const base = { id: "p1", name: "Szczotka", family: "", brand_name: "Src", landing_page: "https://shop.example/p", share_url: "", created_at: "2026-10-12T08:00:00Z" };
const posts = (transport: any) => transport.mock.calls.filter(([, init]: any) => init?.method === "POST").map(([url, init]: any) => [String(url), JSON.parse(init.body)]);

async function workspace(autopilot: any, stages: any[] = [], tab = "ads", extra: any = {}) {
  let current = autopilot;
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.endsWith("/autopilot")) { const action = JSON.parse(String(init?.body)).action; current = action === "start" ? { enabled: true, current_stage: "ads" } : { enabled: false }; return Response.json({ autopilot: current }); }
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "s", stage: tab, status: "completed", result: {}, created_at: "2026-10-12" }, calls: [], assets: [] });
    return Response.json({ product: { ...base, ...extra, autopilot: current }, stages, sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab={tab} onBack={() => {}} />); });
  await flush();
  return transport;
}

it("▶ w nagłówku produktu uruchamia autopilota; w trakcie widać etap i ■ go zatrzymuje", async () => {
  const transport = await workspace(null);
  const play = container.querySelector('.product-bar button[aria-label="Uruchom autopilota"]') as HTMLButtonElement;
  expect(play.textContent).toBe("Start");
  expect(play.title).toBe("Start: konkurencja → AliExpress → research → marka → nasze reklamy → nasz sklep. Staje tylko na Twoich decyzjach.");
  await act(async () => play.click());await flush();
  // Potwierdzenie mówi, co zrobi (tylko brakujące części), na czym stanie i ile to mniej więcej kosztuje.
  expect(vi.mocked(confirmGeneration).mock.calls.at(-1)![0]).toMatchObject({ title: "Uruchomić autopilota?",
    creates: "Po kolei: reklamy konkurencji, sklep konkurencji, AliExpress, research, marka → nasz sklep z domyślnego szablonu → kopie reklam konkurencji, które wybierzesz. Markę zatwierdzi sam — zmienisz ją w zakładce Marka. „Własne” (zdjęcia i film) robisz sam.",
    waits: "zastrzeżenia oferty, wybór reklam konkurencji do skopiowania, domena, cena, wysyłka bez domyślnej, wybór kreacji; na końcu „Opublikuj” i „Uruchom kampanię”.",
    cost: "do ok. 20 USD za research i markę + kopie według Twojego wyboru (koszt zobaczysz przy „Skopiuj wybrane”); domena przy jej zakupie" });
  expect(posts(transport)).toEqual([["/api/products/p1/autopilot", { action: "start" }]]);
  expect(container.querySelector(".product-bar .autopilot-state")?.textContent).toBe("Autopilot: etap Reklamy konkurencji");
  // Etap autopilota pulsuje w zakładkach (spinner przy „Reklamy”), zanim worker go uruchomi.
  expect(container.querySelector('nav button[aria-label="Reklamy konkurencji"] .tab-state')?.getAttribute("data-state")).toBe("running");
  await act(async () => (container.querySelector('.product-bar button[aria-label="Zatrzymaj autopilota"]') as HTMLButtonElement).click());await flush();
  expect(posts(transport).at(-1)).toEqual(["/api/products/p1/autopilot", { action: "stop" }]);
  expect(container.querySelector(".product-bar .autopilot-state")).toBeNull();
});

it("zatrzymany autopilot pokazuje powód i prowadzi do etapu; ▶ wznawia od tego miejsca", async () => {
  const transport = await workspace({ enabled: false, paused_stage: "ads", paused_reason: "Wpisz albo wybierz markę konkurencji w zakładce „Reklamy konkurencji”." }, [], "supplier");
  const note = [...container.querySelectorAll(".status-note")].find(item => item.textContent?.includes("Autopilot zatrzymany"))!;
  expect(note.querySelector(".status-note-title")?.textContent).toBe("Autopilot zatrzymany: Reklamy konkurencji");
  expect(note.textContent).toContain("Wpisz albo wybierz markę konkurencji");
  expect(container.querySelector('.product-bar button[aria-label="Wznów autopilota"]')).toBeTruthy();
  await act(async () => ([...note.querySelectorAll("button")].find(item => item.textContent === "Przejdź do etapu") as HTMLButtonElement).click());await flush();
  expect(container.querySelector('nav button[aria-current="page"]')?.textContent).toBe("Reklamy");
  expect(posts(transport)).toHaveLength(0);
});

it("po wygenerowanej marce ▶ prowadzi dalej (reklamy, sklep); gdy zostaje tylko finał, ▶ nie ma czego robić i znika", async () => {
  const early = [stage("ads", "completed", { ads: [{ id: 1 }] }), stage("store", "completed", {}), ready, stage("research", "completed", {})];
  await workspace(null, [...early, stage("brand", "completed", { approval: { status: "pending" } })], "brand");
  const play = container.querySelector('.product-bar button[aria-label="Uruchom autopilota"]') as HTMLButtonElement;
  await act(async () => play.click());await flush();
  // Gotowe etapy nie wracają w potwierdzeniu ani w koszcie (research i marka już są).
  expect(vi.mocked(confirmGeneration).mock.calls.at(-1)![0]).toMatchObject({ creates: expect.stringMatching(/^Po kolei: marka → nasz sklep z domyślnego szablonu → kopie reklam konkurencji, które wybierzesz/), cost: "kopie według Twojego wyboru (koszt zobaczysz przy „Skopiuj wybrane”); domena przy jej zakupie" });
  await act(async () => root.unmount()); root = createRoot(container); vi.restoreAllMocks();
  await workspace(null, [...early, stage("brand", "completed", { approval: { status: "approved" } }), stage("creatives", "completed", { creatives: [{ id: "c1" }] })], "brand");
  expect(container.querySelector('.product-bar .autopilot-toggle')).toBeTruthy();
  await act(async () => root.unmount()); root = createRoot(container); vi.restoreAllMocks();
  // Marka zatwierdzona, reklamy gotowe, sklep czeka na „Opublikuj” — zostaje tylko finał.
  await workspace(null, [...early, stage("brand", "completed", { approval: { status: "approved" } }), stage("creatives", "completed", { creatives: [{ id: "c1" }] })], "brand", { store_status: "awaiting_publish" });
  expect(container.querySelector('.product-bar .autopilot-toggle')).toBeNull();
});

it("autopilot na Twojej decyzji: „Czeka na Ciebie: zatwierdź cenę” w nagłówku prowadzi do zakładki decyzji, powód w podpowiedzi", async () => {
  const transport = await workspace({ enabled: true, current_stage: "page", gate: "price", gate_text: "zatwierdź cenę", gate_detail: null }, [], "ads");
  const state = container.querySelector(".product-bar .autopilot-state")!;
  expect(state.textContent).toBe("Czeka na Ciebie: zatwierdź cenę");
  expect(state.querySelector("svg")).toBeNull();
  await act(async () => (state.querySelector("button") as HTMLButtonElement).click());await flush();
  expect(container.querySelector('nav button[aria-current="page"]')?.getAttribute("aria-label")).toBe("Nasz sklep");
  expect(container.querySelector('.product-bar button[aria-label="Zatrzymaj autopilota"]')).toBeTruthy();
  expect(posts(transport).filter(([url]: [string]) => url.endsWith("/autopilot"))).toHaveLength(0);
});

// Kopie „jak z domeną”: autopilot czeka na wybór reklam konkurencji; „Bez kopii” pozwala mu iść dalej.
it("bramka kopii: „Czeka na Ciebie: wybierz reklamy konkurencji do skopiowania” prowadzi do Kopii z wyborem reklam; „Bez kopii” idzie dalej", async () => {
  const stages = [stage("ads", "completed", { ads: [{ id: 7 }] }), stage("store", "completed", {}), ready, stage("research", "completed", { documents: {} }),
    stage("brand", "completed", { brand_flow: "research_v2", name: "Ogrzewka", approval: { status: "approved" } })];
  const transport = await workspace({ enabled: true, current_stage: "creatives", gate: "copy_pick", gate_text: "wybierz reklamy konkurencji do skopiowania", gate_detail: "Reklamy konkurencji do wyboru: 1." }, stages, "ads");
  const state = container.querySelector(".product-bar .autopilot-state")!;
  expect(state.textContent).toBe("Czeka na Ciebie: wybierz reklamy konkurencji do skopiowania");
  await act(async () => (state.querySelector("button") as HTMLButtonElement).click());await flush();
  expect(container.querySelector('nav button[aria-current="page"]')?.getAttribute("aria-label")).toBe("Nasze reklamy");
  const note = [...container.querySelectorAll(".status-note")].find(n => n.textContent?.includes("Autopilot czeka na Twój wybór reklam do skopiowania"))!;
  expect(note.textContent).toContain("Kopie robią dokładnie te reklamy.");
  expect(container.querySelector('input[aria-label="Skopiuj reklamę 7"]')).toBeTruthy();
  await act(async () => ([...note.querySelectorAll("button")].find(b => b.textContent === "Bez kopii — autopilot idzie dalej") as HTMLButtonElement).click());await flush();
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")?.textContent).toBe("Iść dalej bez kopii reklam konkurencji?");
  await act(async () => dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click());await flush();
  expect(posts(transport).filter(([url]: [string]) => url.endsWith("/autopilot"))).toEqual([["/api/products/p1/autopilot", { action: "skip_copies" }]]);
  expect(posts(transport).some(([url]: [string]) => url.endsWith("/stages/creatives/start"))).toBe(false);
});

it("lista: autopilot w toku to „Generuje się”, zatrzymany „Czeka na Ciebie”; karta ma mały ▶/■", async () => {
  const products = [
    { ...base, id: "a", name: "W toku", stages: [stage("ads", "completed", { ads: [{ id: 1 }] }), stage("store", "completed", {})], autopilot: { enabled: true, current_stage: "supplier" } },
    { ...base, id: "b", name: "Stoi", stages: [], autopilot: { enabled: false, paused_stage: "ads", paused_reason: "Wpisz albo wybierz markę konkurencji." } },
    { ...base, id: "c", name: "Nic", stages: [ready] },
    { ...base, id: "d", name: "Cena", stages: [ready], autopilot: { enabled: true, current_stage: "page", gate: "price", gate_text: "zatwierdź cenę", gate_detail: "Sklep czeka na cenę." } },
  ];
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => String(input).endsWith("/autopilot") ? Response.json({ autopilot: { enabled: true } }) : Response.json({ products }));
  await act(async () => { root.render(<ProductCatalogue onOpen={() => {}} onSearch={() => {}} />); });
  await flush();
  const count = (label: string) => [...container.querySelectorAll(".filter-option")].find(item => item.querySelector(".filter-option-text")?.childNodes[0]?.textContent === label)?.querySelector(".filter-count")?.textContent;
  expect(count("Generuje się")).toBe("1");
  // Zatrzymany autopilot i „Następny krok: research” bez autopilota — oba czekają na człowieka.
  // Autopilot na Twojej decyzji (cena) to też „Czeka na Ciebie”, nie praca w toku.
  expect(count("Czeka na Ciebie")).toBe("3");
  const row = (name: string) => [...container.querySelectorAll(".product-row")].find(item => item.querySelector(".row-title")?.textContent === name)!;
  expect(row("W toku").querySelector(".row-status")?.textContent).toBe("Autopilot: etap AliExpress");
  expect(row("W toku").querySelector('.track-block[aria-label^="AliExpress"]')?.getAttribute("data-state")).toBe("running");
  expect(row("W toku").querySelector('button[aria-label="Zatrzymaj autopilota"]')).toBeTruthy();
  expect(row("Stoi").querySelector(".row-status")?.textContent).toBe("Autopilot zatrzymany: Wpisz albo wybierz markę konkurencji.");
  expect(row("Cena").querySelector(".row-status")?.textContent).toBe("Czeka na Ciebie: zatwierdź cenę");
  await act(async () => (row("Nic").querySelector('button[aria-label="Uruchom autopilota"]') as HTMLButtonElement).click());await flush();
  expect(posts(transport)).toEqual([["/api/products/c/autopilot", { action: "start" }]]);
  expect(container.querySelectorAll('.product-row .autopilot-toggle')).toHaveLength(4);
});

it("ścieżka: działający autopilot pulsuje na swoim etapie i liczy się jako praca w toku", () => {
  const product: any = { stages: [stage("ads", "completed", { ads: [{ id: 1 }] })], autopilot: { enabled: true, current_stage: "ads" } };
  const track = trackOf(product);
  // Reklamy gotowe, worker jeszcze nie ruszył sklepu — pulsuje następny etap autopilota.
  expect(track.find(block => block.key === "store")).toMatchObject({ state: "running", note: "autopilot" });
  expect(track.find(block => block.key === "creatives")?.state).toBe("locked");
  expect(inProgress(product, track)).toBe(true);
  // Po marce autopilot prowadzi nasze reklamy i sklep: zatwierdzona marka, reklamy w drodze — pulsują „Nasze reklamy”.
  const after: any = { stages: [stage("ads", "completed", { ads: [{ id: 1 }] }), stage("store", "completed", {}), ready, stage("research", "completed", {}), stage("brand", "completed", { approval: { status: "approved" } })],
    autopilot: { enabled: true, current_stage: "creatives" } };
  expect(trackOf(after).find(block => block.key === "creatives")).toMatchObject({ state: "running", note: "autopilot" });
  expect(autopilotPaused({ stages: [], autopilot: { enabled: false, paused_reason: "x" } })).toBe(true);
  expect(autopilotPaused({ stages: [], autopilot: { enabled: false, paused_reason: null } })).toBe(false);
});
