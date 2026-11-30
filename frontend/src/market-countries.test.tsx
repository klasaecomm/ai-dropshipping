// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { loadMarkets } from "./lib/market";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Kraje produktu (każdy krok robi się sam dla wielu krajów): flagi w pasku produktu, chipy krajów w Reklamach i Własnych przełączają tylko oglądany kraj
// (odczyt z ?market=, bez zmiany ustawienia panelu), przyciski nowej pracy mówią, dla ilu krajów ruszy.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const profile = (id: string, kraj: string, jezyk: string, currency: string) => ({ id, version: 1, country: id.slice(3), content_locale: id, language: id.slice(0, 2), currency, path: id.toLowerCase(), pl: { kraj, w_kraju: "", jezyk, po: "" } });
const profiles = [profile("pl-PL", "Polska", "polski", "PLN"), profile("de-DE", "Niemcy", "niemiecki", "EUR"), profile("fr-BE", "Belgia", "francuski", "EUR"), profile("nl-BE", "Belgia", "niderlandzki", "EUR")];
const setting = { market_id: "pl-PL", market_ids: ["pl-PL", "de-DE"], revision: 5, label: "Polska · polski · PLN", profile: profiles[0] };
const ready = [
  { key: "supplier", status: "completed", session_id: "sup1", result: { selected_product: { ready: true } } },
  { key: "research", status: "completed", session_id: "r1", result: { documents: {} } },
  { key: "brand", status: "completed", session_id: "b1", result: { brand_flow: "research_v2", name: "Ogrzewka", approval: { status: "approved" } } },
  { key: "ads", status: "completed", session_id: "ads1", result: { ads: [{ id: "1", media_url: "https://cdn.example/a.mp4", media_type: "video" }] } },
];
const product = { id: "p1", name: "Rękawica", brand_name: "Src", landing_page: "https://shop.example/p",
  markets: [{ id: "pl-PL", country: "PL", state: "done" }, { id: "fr-BE", country: "BE", state: "error" }, { id: "de-DE", country: "DE", state: "working" }] };
const emptyView = { concepts: [], creatives: [], rules: [], angles: [], facts: null, assets: [], series: [], kpi: null, kpi_defaults: { max_cpa: null, min_roas: null, min_zakupy: 5, min_dni: 3, waluta: "PLN", zapas: 5 }, photos: [], wyniki: [] };
let reads: string[], posts: { url: string; body: any }[];
beforeEach(async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); sessionStorage.clear(); reads = []; posts = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/markets") return Response.json({ profiles, setting });
    if (init?.method === "POST") { posts.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json({ id: "s-pl", created: true, sessions: [{ market_id: "pl-PL", id: "s-pl", created: true }, { market_id: "de-DE", error: "Ten etap produktu już trwa (rynek: Niemcy)." }] }, { status: 202 }); }
    reads.push(url);
    if (url.startsWith("/api/products/p1/own")) return Response.json(emptyView);
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "own-de", stage: "own", status: "running", input: {} }, calls: [], assets: [] });
    const de = url.endsWith("?market=de-DE");
    return Response.json({ product, stages: [...ready, de ? { key: "own", status: "running", session_id: "own-de", market_id: "de-DE" } : { key: "own", status: "completed", session_id: "own-pl", market_id: "pl-PL" }], sessions: [], assets: [] });
  });
  await loadMarkets();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const mount = async (tab: string) => { await act(async () => { root.render(<ProductWorkspace id="p1" initialTab={tab} onBack={() => {}} />); }); await act(flush); };
const chips = () => [...host.querySelectorAll<HTMLButtonElement>(".market-chip")];

it("flagi w pasku produktu i chipy krajów w Własnych: kraj oglądany lokalnie przez ?market=, seria zdjęć bez liczby krajów", async () => {
  await mount("own");
  // Pasek produktu: flagi w kolejności dodania, przy Belgii kod języka, stan w podpowiedzi.
  expect([...host.querySelectorAll(".product-bar .market-flag")].map((f) => [f.textContent?.replace(/:.*/, ""), f.getAttribute("data-state"), f.getAttribute("title")]))
    .toEqual([["🇵🇱Polska", "done", "Polska: Gotowe"], ["🇧🇪FRBelgia (francuski)", "error", "Belgia (francuski): Błąd"], ["🇩🇪Niemcy", "working", "Niemcy: Generuje się"]]);
  // Chipy: kraje produktu, domyślnie rynek główny.
  expect(chips().map((c) => [c.textContent, c.getAttribute("aria-pressed")])).toEqual([
    ["🇵🇱PolskaGotowe", "true"], ["🇧🇪FRBelgia (francuski)Błąd", "false"], ["🇩🇪NiemcyGeneruje się", "false"]]);
  expect(reads).toContain("/api/products/p1");expect(reads).toContain("/api/products/p1/own");
  // Seria zdjęć powstaje w rynku głównym — kraje dostają tłumaczenia ulubionych, więc przycisk nie mówi o liczbie krajów;
  // kraj, dla którego praca nie ruszyła, jest pokazany wprost.
  const generate = [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Generuj"))!;
  expect(generate.textContent).toBe("Generuj 3 kreacje");
  await act(async () => { generate.click(); }); await act(flush);
  expect(posts.map((p) => [p.url, p.body.own.job, p.body.market_revision, p.body.market_id])).toEqual([["/api/products/p1/stages/own/start", "concepts", 5, undefined]]);
  expect(host.textContent).toContain("Ruszyło dla: Polska. Nie ruszyło dla: Niemcy — Ten etap produktu już trwa (rynek: Niemcy).");
  // Chip Niemiec: odczyt produktu i galerii tego kraju, bez zapisu ustawienia krajów.
  reads = [];
  await act(async () => { chips()[2].click(); }); await act(flush);
  expect(reads).toContain("/api/products/p1?market=de-DE");expect(reads).toContain("/api/products/p1/own?market=de-DE");
  expect(chips().map((c) => c.getAttribute("aria-pressed"))).toEqual(["false", "false", "true"]);
  expect(posts).toHaveLength(1);
  expect(host.querySelector(".stage-head")?.textContent).toContain("W trakcie");
});

it("Kopie konkurencji: przycisk mówi, dla ilu krajów ruszy praca", async () => {
  await mount("creatives");
  const start = [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Skopiuj"))!;
  expect(start.textContent).toBe("Skopiuj wybrane (0) · 2 kraje");
  expect(chips().map((c) => c.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
});
