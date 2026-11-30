// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { confirmGeneration } from "./lib/generation";
import {OWN_FAST_POLICY} from "../../shared/own-generation";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Zakładka „Własne” (etap 2): generator po lewej, kreacje po prawej, bez kampanii i ustawień wiedzy.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const product = { id: "p1", name: "Rękawica", brand_name: "Src", landing_page: "https://shop.example/p" };
const C1 = "00000000-0000-4000-8000-000000000001", C2 = "00000000-0000-4000-8000-000000000002", K1 = "00000000-0000-4000-8000-000000000003";
const ready = [
  { key: "supplier", status: "completed", session_id: "sup1", result: { selected_product: { ready: true } } },
  { key: "research", status: "completed", session_id: "r1", result: { documents: {} } },
  { key: "brand", status: "completed", session_id: "b1", result: { brand_flow: "research_v2", name: "Ogrzewka", approval: { status: "approved" } } },
];
const view = {
  concepts: [
    { id: C2, generation_method:OWN_FAST_POLICY, numer: 2, source: "research", typ: "my kontra oni", format_id: null, angle: "Taśma kontra rękawica", slogan: "Taśma się kończy, rękawica nie", copy_pl: { hook: "Ile rolek taśmy w miesiącu?", cta: "Sprawdź" }, produkcja: null, pattern_ad_id: null, aspect: "4:5", warning: null, excluded: false },
    { id: C1, generation_method:OWN_FAST_POLICY, numer: 1, source: "research", typ: "przed i po", format_id: null, angle: "Sweter przed i po", slogan: "Minuta i po sierści", copy_pl: {}, produkcja: null, pattern_ad_id: null, aspect: "4:5", warning: null, excluded: false },
  ],
  creatives: [{ id: K1, concept_id: C1, numer: 1, wariant: null, status: "done", asset_id: "a2", versions: [{ asset_id: "a1", reason: "render" }, { asset_id: "a2", reason: "poprawka: logo" }],
    review: { ready: false, issues: ["Produkt wygląda na wklejony"] }, uwagi: null, error: null, for_ads: false,
    rules_result: { zasady: [{ numer: 1, dotyczy: true, zlamana: true, co: "Kot stoi na podłodze" }], do_poprawy: true }, meta_text: null }],
  rules: [{ id: "r-1", numer: 1, tresc: "Kot leży na kanapie", kiedy: "", aktywna: true }],
  angles: [{ id: "a-1", numer: 1, nazwa: "Sierść na swetrze", bol: "Przed wyjściem sweter cały w kocich włosach.", obietnica: "Minuta z rękawicą i czysty sweter.", hook: "Sierść na swetrze przed wyjściem?", dla_kogo: "Właściciele kotów" }],
  facts: null, assets: [], series: [], kpi: null, kpi_defaults: { max_cpa: null, min_roas: null, min_zakupy: 5, min_dni: 3, waluta: "PLN", zapas: 5 }, photos: [],
  wyniki: [{ id: "w1", creative_id: K1, numer: 1, nazwa: "Reklama A", okno_od: "2026-10-01", okno_do: "2026-10-05", waluta: "PLN", wydatek: 180, zakupy: 9, przychod: 560, dni: 5, cpa: 20, roas: 3.11, spelnia: true, powod: "Osiąga ustalone KPI sprzedażowe." }],
};
async function mount(stages: any[], session: any = null, own: any = view, tab = "own") {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/api/products/p1/own")) return Response.json(own);
    if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
    if (url.includes("/start") || url.includes("/undo")) return Response.json({ id: "new", created: true });
    return Response.json({ product, stages, sessions: session ? [session] : [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab={tab} onBack={() => {}} />); await new Promise(resolve => setTimeout(resolve, 0)); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return transport;
}
const button = (label: string) => { const all = [...container.querySelectorAll("button")]; return (all.find(item => item.textContent?.trim() === label) ?? all.find(item => item.textContent?.trim().startsWith(label)))!; };
const click = async (label: string) => { await act(async () => { button(label).click(); for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); };
const posts = (transport: any) => transport.mock.calls.filter(([, init]: any) => init?.method === "POST").map(([url, init]: any) => [String(url), JSON.parse(init.body)]);
const expandSettings = async () => {
  await act(async () => {
    const details = container.querySelector<HTMLDetailsElement>('.own-settings-more')!;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
};
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it('gdy są tylko starsze reklamy, pokazuje je zamiast pustej galerii, bez nowych zleceń',async()=>{
  const older={...view,concepts:view.concepts.map(c=>({...c,generation_method:null}))};
  const transport=await mount(ready,null,older);
  expect(container.querySelector('article[aria-label="Kreacja 1"]')).not.toBeNull();
  await click('Schowaj starsze');expect(container.querySelector('article[aria-label="Kreacja 1"]')).toBeNull();
  expect(container.textContent).toContain('Starsze kreacje są ukryte');
  await click('Pokaż starsze (1)');expect(container.querySelector('article[aria-label="Kreacja 1"]')).not.toBeNull();
  expect(posts(transport)).toHaveLength(0);
});

it('przy nowszej serii nadal chowa archiwum, a filtr serduszek obejmuje starsze ulubione',async()=>{
  const mixed={...view,concepts:view.concepts.map(c=>c.id===C1?{...c,generation_method:null,editorial:{gallery_archived_at:'2026-10-15'}}:c),
    creatives:[{...view.creatives[0],ulubiona:true},{...view.creatives[0],id:'k2',numer:2,concept_id:C2,ulubiona:false}]};
  const transport=await mount(ready,null,mixed);
  expect(container.querySelector('article[aria-label="Kreacja 1"]')).toBeNull();
  expect(container.querySelector('article[aria-label="Kreacja 2"]')).not.toBeNull();
  await click('Polubione do kampanii: 1');
  expect(container.querySelector('article[aria-label="Kreacja 1"]')).not.toBeNull();
  expect(container.querySelector('article[aria-label="Kreacja 2"]')).toBeNull();
  expect(posts(transport)).toHaveLength(0);
});

it('tekst posta z nowej metody jest dostępny także bez formatu z biblioteki',async()=>{
  const own={...view,concepts:view.concepts.map(c=>c.id===C1?{...c,visible_text:[],copy_pl:{primary_text:'przed wyjściem znowu cały sweter w sierści'}}:c)};
  await mount(ready,null,own);
  const post=container.querySelector('article[aria-label="Kreacja 1"] details.more-options');
  expect(post?.querySelector('summary')?.textContent).toBe('Tekst posta');
  expect(post?.querySelector('p')?.textContent).toBe('przed wyjściem znowu cały sweter w sierści');
});

// Liczba polubionych kreacji z jednego angle'a — panel nad kreacjami.
it("polubione do kampanii: liczba według angle'a, ostrzeżenie przy 3 z jednego i angle'e bez polubionych", async () => {
  const c = (n: number, k: string | null, angle = "powód") => ({ id: `00000000-0000-4000-8000-00000000c${n}0`.slice(0, 36), numer: n, source: "research", angle, slogan: `S${n}`, aspect: "4:5", excluded: false, kierunek: k ? { id: k, nazwa: k === "a-1" ? "Sierść na swetrze" : "Chłodna poduszka" } : null });
  const k = (n: number, ulubiona: boolean) => ({ id: `00000000-0000-4000-8000-00000000d${n}0`.slice(0, 36), concept_id: `00000000-0000-4000-8000-00000000c${n}0`.slice(0, 36), numer: n, status: "done", asset_id: `img-${n}`, versions: [], review: null, error: null, ulubiona });
  const own = { ...view, concepts: [c(1, "a-2"), c(2, "a-2"), c(3, "a-2"), c(4, null, "Wstyd przed gośćmi"), c(5, "a-1"), c(6, "a-2")], creatives: [k(1, true), k(2, true), k(3, true), k(4, true), k(5, false), k(6, false)],
    assets: [1, 2, 3, 4, 5, 6].map(n => ({ id: `img-${n}`, mime_type: "image/png" })), copy_favorites: 2 };
  const transport = await mount(ready, null, own);
  const panel = container.querySelector('[aria-label="Polubione do kampanii"]')!;
  expect(panel.textContent).toContain("Polubione do kampanii: 4");expect(panel.textContent).toContain("kopie konkurencji: 2");
  const items = [...panel.querySelectorAll("li")].map(li => [li.textContent, li.getAttribute("data-many")]);
  expect(items).toEqual([["Chłodna poduszka3", "true"], ["Wstyd przed gośćmi1", "false"]]);
  expect(panel.textContent).toContain("3 polubione z angle'a „Chłodna poduszka”");
  expect(panel.textContent).toContain("Angle'e bez polubionej kreacji: Sierść na swetrze");
  // Filtr: klik w angle pokazuje tylko jego kreacje, także starsze; drugi klik albo „Pokaż wszystkie” wraca.
  const tiles = () => [...container.querySelectorAll(".own-tile")].map(t => t.getAttribute("aria-label"));
  const before = tiles();
  await click("Polubione do kampanii: 4");
  expect(tiles().sort()).toEqual(["Kreacja 1", "Kreacja 2", "Kreacja 3", "Kreacja 4"]);
  expect(container.textContent).not.toContain("Pomysły bez grafiki");
  await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>("li button")][0].click(); });
  expect(tiles().sort()).toEqual(["Kreacja 1", "Kreacja 2", "Kreacja 3"]);
  expect(container.textContent).toContain("Pokazuję tylko polubione kreacje z angle'a „Chłodna poduszka”");
  await act(async () => { [...panel.querySelectorAll<HTMLButtonElement>(".own-liked-rest button")][0].click(); });
  expect(tiles()).toEqual(["Kreacja 5"]);
  await click("Pokaż wszystkie");
  expect(tiles()).toEqual(before);  // Kreacja bez wybranego angle'a (własny powód zakupu) — „Pogrupuj angle'e” zleca grupowanie przez AI.
  await click("Pogrupuj angle'e (1)");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own)).toEqual([{ job: "angle_groups" }]);
});


it("po usunięciu ostatniego serca filtr zostaje pusty zamiast pokazywać niepolubione", async () => {
  const own={...view,creatives:[{...view.creatives[0],ulubiona:true},{...view.creatives[0],id:"k2",concept_id:C2,numer:2,ulubiona:false}]};
  const transport=await mount(ready,null,own);
  await click("Polubione do kampanii: 1");
  expect(container.querySelector('article[aria-label="Kreacja 1"]')).not.toBeNull();
  expect(container.querySelector('article[aria-label="Kreacja 2"]')).toBeNull();
  own.creatives[0].ulubiona=false;
  await act(async()=>{container.querySelector<HTMLButtonElement>('button[aria-label="Usuń z ulubionych: kreacja 1"]')!.click();await new Promise(r=>setTimeout(r,0));});
  expect(container.querySelectorAll('.own-tile')).toHaveLength(0);
  expect(container.textContent).toContain("Nie ma polubionych kreacji w tym widoku");
  expect(container.querySelector('.own-liked-toggle')?.getAttribute('aria-pressed')).toBe('true');
  await click("Pokaż wszystkie");
  expect(container.querySelectorAll('.own-tile')).toHaveLength(2);
  expect(posts(transport).some(([url]:any)=>url.endsWith('/stages/own/start'))).toBe(false);
});

it("generator rysuje od razu, pomysły bez grafiki dorysowujemy, a kreację można cofnąć", async () => {
  const transport = await mount(ready);
  // Ten sam układ paneli co reszta produktu: generator w lewym panelu, kreacje w prawym.
  expect(container.querySelector(".own-layout > .pane-side .own-generator")).not.toBeNull();
  expect(container.querySelector(".own-layout > .pane-main .own-results")).not.toBeNull();
  expect(container.textContent).toContain("Kreacje (1)");
  expect(container.textContent).toContain("Pomysły bez grafiki: 1");
  // Uwagi AI przy zdjęciu to plakietka; treść po kliknięciu.
  expect(container.textContent).toContain("Uwagi AI");expect(container.textContent).not.toContain("Do sprawdzenia");
  await click("Uwagi AI");
  expect(container.textContent).toContain("Produkt wygląda na wklejony");
  expect(button("Generuj 3 kreacje").disabled).toBe(false);
  await expandSettings();
  await pick("Kierunek", "Sierść na swetrze");
  await click("Generuj 3 kreacje");
  await click("Narysuj");
  await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Cofnij kreację 1"]')!.click(); for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  const sent = posts(transport);
  expect(sent.filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own)).toEqual([
    { job: "concepts", source: "research", aspect: "4:5", medium: "obraz", render: true, count: 3, inspire: false, portfolio: {mode:"mix",notes:""}, angle_id: "a-1" },
    { job: "render", concept_ids: [C2] },
  ]);
  expect(sent.some(([url]: any) => url.endsWith(`/own/creatives/${K1}/undo`))).toBe(true);
  expect(sent.every(([, body]: any) => !body.own || typeof body.request_id === "string")).toBe(true);
});

// Zasady wróciły na ekran jako „Zasady dla wszystkich kreacji” — reszta zostaje ukryta.
it("widok jest minimalny: bez kampanii, wzorców konkurencji, wgrywania kreacji i wiedzy o hakach", async () => {
  await mount(ready);
  const text = container.textContent ?? "";
  for (const hidden of ["Serie i kolejne testy", "KPI", "Rozwijaj zwycięzców", "marki źródłowej", "Wzorzec konkurencji", "Wgraj wideo lub obraz", "wiedza o hakach", "Zasady kreacji", "Tekst do Meta", "Do reklam", "Jak produkt działa"])
    expect(text).not.toContain(hidden);
  for (const hidden of ["Skąd pomysł", "Z formatu", "Z linku", "Wybrane formaty", "Biblioteka inspiracji", "seria wzorcowa"])
    expect(text).not.toContain(hidden);
  expect(container.querySelector('.own-settings-more')?.hasAttribute('open')).toBe(false);
  expect(container.querySelector('.own-angle-item')).toBeNull();
  expect(container.querySelector('select')?.options.length).toBe(10);
  // Oprawa domyślnie „Różnorodne” — krótki wiersz zamiast dużych kafli.
  expect([...container.querySelectorAll(".own-setting-row")].find(r => r.querySelector("span")?.textContent === "Oprawa")?.querySelector("summary")?.textContent).toBe("Różnorodne");
  expect(container.textContent).not.toContain("Wskazówki");expect(container.textContent).not.toContain("Mój pomysł");
});

it("trwające zlecenie blokuje ustawienia i kolejne generowanie", async () => {
  await mount(ready);
  await act(async () => root.unmount());
  root = createRoot(container);
  await mount([...ready, { key: "own", status: "running", session_id: "o1", message: "Render 1/2" }], { id: "o1", stage: "own", status: "running", message: "Render 1/2", input: {} });
  expect(container.textContent).toContain("Render 1/2");
  expect(container.querySelector('.own-results .status-note[data-tone="running"]')?.textContent).toContain("„Popraw”, „Podobne”");
  expect(button("Narysuj").disabled).toBe(true);
  expect(button("Generuj 3 kreacje").disabled).toBe(true);
  expect(container.querySelector<HTMLFieldSetElement>(".own-generator-settings")!.disabled).toBe(true);
});

it("bez zatwierdzonej marki nie pokazuje generatora", async () => {
  await mount([ready[0], { key: "brand", status: "completed", session_id: "b1", result: { brand_flow: "research_v2", approval: { status: "pending" } } }]);
  expect(container.textContent).toContain("Najpierw zatwierdź markę w zakładce Marka");
  expect(container.textContent).not.toContain("Generuj");
});

// Ustawienia jako krótkie wiersze z listą: wiersz o nazwie row, opcja o podpisie option.
const pick = async (row: string, option: string) => {
  const line = [...container.querySelectorAll(".own-setting-row")].find(r => r.querySelector("span")?.textContent === row)!;
  await act(async () => { [...line.querySelectorAll<HTMLButtonElement>(".filter-option")].find(b => b.textContent?.startsWith(option))!.click(); });
};
const setText = async (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { await act(async () => { Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const choose = async (label: string, value: string) => {
  const select = [...container.querySelectorAll("label")].find(l => l.textContent?.startsWith(label))!.querySelector("select")!;
  await act(async () => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
};
it("liczba 10, kadr, naturalne oprawy i pomysł tej serii trafiają do zaakceptowanego generatora", async () => {
  const transport = await mount(ready);
  await choose("Kadr", "9:16");
  await choose("Liczba reklam", "10");
  await expandSettings();
  await pick("Oprawa", "Naturalne zdjęcia");
  await setText(container.querySelector<HTMLTextAreaElement>('.own-idea-field textarea')!, "  Przed wyjściem do pracy, zdjęcie jak z telefonu  ");
  await click("Generuj 10 kreacji");
  const jobs = posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own);
  expect(jobs).toEqual([{job:"concepts", source:"research", aspect:"9:16", medium:"obraz", render:true, count:10, inspire:false,
    portfolio:{mode:"native",notes:"",pomysl:{tresc:"Przed wyjściem do pracy, zdjęcie jak z telefonu",hak:"",doslownie:false}}}]);
  expect(transport.mock.calls.some(([url]) => String(url).includes('/api/own/catalog'))).toBe(false);
});

it("pomysł wiąże reklamy tej serii bez dodatkowego checkboxa; przełączanie rodzaju nie gubi pomysłu ani haka", async () => {
  const transport = await mount(ready);
  expect(container.querySelector('.own-idea-strict')).toBeNull();
  await setText(container.querySelector<HTMLTextAreaElement>(".own-idea-field textarea")!, "Poduszka jako prezent na święta dla mamy");
  await setText(container.querySelector<HTMLInputElement>('.own-hook input[type="text"]')!, "Prezent, przy którym mama się wyśpi");
  await act(async () => { container.querySelector<HTMLInputElement>('.own-hook input[type="checkbox"]')!.click(); });
  // Film i z powrotem: ten sam tekst, bez dodatkowego trybu pomysłu.
  await act(async () => { container.querySelector<HTMLInputElement>('input[value="film"]')!.click(); });
  expect(container.querySelector<HTMLTextAreaElement>(".own-idea-field textarea")!.value).toBe("Poduszka jako prezent na święta dla mamy");
  expect(container.querySelector('.own-idea-strict')).toBeNull();
  await act(async () => { container.querySelector<HTMLInputElement>('input[value="image"]')!.click(); });
  await click("Generuj 3 kreacje");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own.portfolio)).toEqual([
    { mode: "mix", notes: "", pomysl: { tresc: "Poduszka jako prezent na święta dla mamy", hak: "Prezent, przy którym mama się wyśpi", doslownie: true } }]);
});

it("krótki pomysł dotyczy wybranej liczby reklam; następna seria bez pomysłu wraca do researchu i nie zapisuje zasady", async () => {
  const transport = await mount(ready);
  await choose("Liczba reklam", "4");
  await setText(container.querySelector<HTMLTextAreaElement>(".own-idea-field textarea")!, "Prezent");
  await click("Generuj 4 kreacje");
  await setText(container.querySelector<HTMLTextAreaElement>(".own-idea-field textarea")!, "");
  await choose("Liczba reklam", "2");
  await click("Generuj 2 kreacje");
  const jobs = posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own);
  expect(jobs).toHaveLength(2);
  expect(jobs[0]).toMatchObject({count:4,portfolio:{notes:"",pomysl:{tresc:"Prezent"}}});
  expect(jobs[1]).toMatchObject({count:2,portfolio:{notes:""}});
  expect(jobs[1].portfolio.pomysl).toBeUndefined();
  expect(posts(transport).some(([url]:any) => /rules/.test(url))).toBe(false);
});

it("domyślnie seria nie wybiera zapisanego angle'a ani starej biblioteki", async () => {
  const transport = await mount(ready, null, {...view, angles:Array.from({length:100}, (_,i)=>({...view.angles[0],id:`a-${i}`}))});
  expect(container.querySelector('.own-angle')).toBeNull();
  await click('Generuj 3 kreacje');
  expect(posts(transport).map(([,b]:any)=>b.own)).toEqual([{job:"concepts", source:"research", aspect:"4:5", medium:"obraz", render:true,
    count:3, inspire:false, portfolio:{mode:"mix",notes:""}}]);
});

it("„Własne” to podzakładka „Reklamy”, obok kopii reklam konkurencji", async () => {
  await mount(ready, null, view, "creatives");
  const active = () => container.querySelector('nav button[aria-current="page"]')?.getAttribute("aria-label");
  expect([...container.querySelectorAll("nav button")].map(b => b.getAttribute("aria-label"))).not.toContain("Własne kreacje");
  expect(active()).toBe("Nasze reklamy");
  const tabs = () => [...container.querySelectorAll('[role="tablist"][aria-label="Nasze reklamy"] [role="tab"]')].map(b => `${b.textContent}:${b.getAttribute("aria-selected")}`);
  expect(tabs()).toEqual(["Kopie konkurencji:true", "Własne:false"]);
  expect(container.textContent).not.toContain("Generuj");
  await click("Własne");
  expect(tabs()).toEqual(["Kopie konkurencji:false", "Własne:true"]);
  expect(active()).toBe("Nasze reklamy");
  expect(container.textContent).toContain("Nowa seria");
  expect(container.textContent).toContain("Kreacje (1)");
  await click("Kopie konkurencji");
  // Produkt bez pobranych reklam konkurencji: kopii nie da się zrobić, więc zamiast przycisku jest przejście do „Własnych”.
  expect(container.textContent).toContain("Nie ma reklam konkurencji do skopiowania");
  expect(container.textContent).not.toContain("Skopiuj reklamy konkurencji");
});

it("„Popraw kreację”, gdy zlecenie nie ruszyło: powód widać przy przycisku, a pole zostaje otwarte", async () => {
  const transport = await mount(ready);
  const base = transport.getMockImplementation()!;
  const blocked = "Poprzednia praca na tym etapie ma nierozliczoną operację — została przerwana w trakcie. Kliknij „Wznów” u góry zakładki, żeby ją dokończyć; potem uruchomisz kolejną.";
  transport.mockImplementation(async (input, init) => String(input).endsWith("/stages/own/start") ? Response.json({ error: blocked }, { status: 409 }) : base(input, init));
  await click("Popraw");
  await act(async () => { const el = container.querySelector<HTMLTextAreaElement>('[aria-label="Co poprawić"]')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "popraw całą kreację"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Popraw kreację");
  const panel = container.querySelector(".own-panel")!;
  expect(panel.querySelector('[role="alert"]')?.textContent).toContain("Kliknij „Wznów”, żeby ją dokończyć");
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Co poprawić"]')!.value).toBe("popraw całą kreację");
});

it("zasada dla wszystkich kreacji: wpisana raz sprawdza i poprawia wszystkie kreacje, które ją łamią", async () => {
  const transport = await mount(ready);
  expect(container.querySelector(".own-rules")?.textContent).toContain("Zasady dla wszystkich kreacji (1)");
  expect(container.querySelector(".own-rules")?.textContent).toContain("Kot leży na kanapie");
  expect(container.textContent).toContain("Łamie zasady: 1 (Kot stoi na podłodze)");
  await click("Dodaj zasadę");
  await act(async () => { const el = container.querySelector<HTMLTextAreaElement>('[aria-label="Nowa zasada"]')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "Przed i po: ta sama kanapa w tym samym kolorze"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { const el = container.querySelector<HTMLInputElement>('[aria-label="Kiedy stosować"]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "kreacje przed i po"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Dodaj i popraw kreacje");
  const sent = posts(transport);
  const rule = sent.find(([url]: any) => url.endsWith("/api/products/p1/own/rules"));
  expect(rule?.[1]).toEqual({ tresc: "Przed i po: ta sama kanapa w tym samym kolorze", kiedy: "kreacje przed i po" });
  expect(sent.filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own)).toEqual([{ job: "rules_apply" }]);
});

it("„Popraw z AI”: doradca przepisuje zasadę, a „Użyj tej wersji” wstawia ją do pola", async () => {
  const rada = { ok: false, uwagi: "Opisz, co ma być widać, zamiast co jest źle.", tresc: "Na kreacji przed i po obie połowy pokazują tę samą kanapę: ten sam kolor, kształt i tkanina; po lewej z sierścią, po prawej czysta.", kiedy: "kreacje typu przed i po", powtarza: null };
  const stages = [...ready, { key: "own", status: "completed", session_id: "o9", result: { own_job: "rule_advice", rada } }];
  const transport = await mount(stages, { id: "o9", stage: "own", status: "completed", result: { own_job: "rule_advice", rada }, input: {} });
  await click("Dodaj zasadę");
  await act(async () => { const el = container.querySelector<HTMLTextAreaElement>('[aria-label="Nowa zasada"]')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, "kanapa ma być taka sama"); el.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Popraw z AI");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own)).toEqual([{ job: "rule_advice", tresc: "kanapa ma być taka sama", kiedy: "" }]);
  expect(container.querySelector(".own-rule-advice")?.textContent).toContain("Propozycja AI: Na kreacji przed i po obie połowy pokazują tę samą kanapę");
  await click("Użyj tej wersji");
  expect(container.querySelector<HTMLTextAreaElement>('[aria-label="Nowa zasada"]')!.value).toBe(rada.tresc);
  expect(container.querySelector<HTMLInputElement>('[aria-label="Kiedy stosować"]')!.value).toBe("kreacje typu przed i po");
});

// „Podobne” czekało 40 min na zajętą maszynę AI, a panel pokazywał tylko „Trwa zlecenie”.
it("kolejka maszyny AI: widać od ilu minut czeka; kontynuację można zacząć w nowej rozmowie", async () => {
  const own = { job: "variations", mode: "blisko", count: 3, creative_id: "c-1" };
  const running = { id: "q1", stage: "own", status: "running", message: "Czeka w kolejce na maszynę AI już 16 min", input: { options: { own } } };
  const stages = [...ready, { key: "own", status: "running", session_id: "q1", message: running.message }];
  const transport = await mount(stages, running, { ...view, kolejka: { session_id: "q1", since: "2026-10-13T07:19:31Z", minutes: 16, continued: true, own } });
  expect(container.textContent).toContain("Czeka w kolejce na maszynę AI (16 min)");
  expect(container.textContent).toContain("Maszyna AI jest zajęta innymi zadaniami");
  expect(container.textContent).not.toContain("Trwa zlecenie dla tego produktu");
  await click("Zacznij w nowej rozmowie");
  const sent = posts(transport);
  expect(sent[0][0]).toBe("/api/sessions/q1/cancel");
  expect(sent.find(([url]: any) => url.endsWith("/stages/own/start"))![1]).toMatchObject({ own, fresh_conversation: true, request_id: expect.any(String) });
});

it("przeciążony model AI: ramka mówi prawdziwą przyczynę i godzinę kolejnej próby; „Spróbuj teraz” zleca od razu w nowej rozmowie", async () => {
  const own = { job: "concepts", source: "research", count: 3, aspect: "4:5", medium: "obraz", render: true, angle_id: "a-1" };
  const running = { id: "q2", stage: "own", status: "running", message: "Model AI jest teraz przeciążony", input: { options: { own } } };
  const stages = [...ready, { key: "own", status: "running", session_id: "q2", message: running.message }];
  const retry = "2026-10-13T07:15:54Z";
  const transport = await mount(stages, running, { ...view, kolejka: { session_id: "q2", since: null, minutes: 0, continued: true, own, reason: "model_overloaded", retry_at: retry, attempt: 6 } });
  expect(container.textContent).toContain(`Model AI chwilowo przeciążony — kolejna próba o ${new Date(retry).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}`);
  expect(container.textContent).toContain("Dostawca AI odrzuca teraz zlecenia");
  expect(container.textContent).not.toContain("Czeka w kolejce na maszynę AI");
  await click("Spróbuj teraz");
  const sent = posts(transport);
  expect(sent[0][0]).toBe("/api/sessions/q2/cancel");
  expect(sent.find(([url]: any) => url.endsWith("/stages/own/start"))![1]).toMatchObject({ own, fresh_conversation: true });
});

// Serduszko „ulubiona” przy kreacji — kampania zaznacza ulubione na start.
it("serduszko ulubionej kreacji zapisuje zmianę i działa także w trakcie innego zlecenia", async () => {
  const transport = await mount(ready);
  const heart = container.querySelector<HTMLButtonElement>(".own-tile .fav-heart")!;
  expect(heart.getAttribute("aria-pressed")).toBe("false");expect(heart.disabled).toBe(false);
  await act(async () => { heart.click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); });
  const sent = posts(transport).filter(([url]: any) => url.endsWith("/favorite"));
  expect(sent).toHaveLength(1);expect(sent[0][0]).toMatch(/^\/api\/products\/p1\/own\/creatives\/[^/]+\/favorite$/);expect(sent[0][1]).toEqual({ value: true });
});

it("trwające zlecenie: puste kafelki w miejscu kreacji, które powstają; gotowe zajmują ich miejsce", async () => {
  const running = { id: "o7", stage: "own", status: "running", message: "Piszę pomysły: 0/3 gotowe", input: { options: { own: { job: "concepts", source: "research", count: 3, aspect: "9:16", medium: "obraz", render: true } } } };
  const stages = [...ready, { key: "own", status: "running", session_id: "o7", message: "Piszę pomysły: 0/3 gotowe" }];
  await mount(stages, running);
  const pending = () => [...container.querySelectorAll('[aria-label="Kreacja w przygotowaniu"]')];
  expect(pending()).toHaveLength(3);
  expect((pending()[0].querySelector(".own-skeleton") as HTMLElement).style.aspectRatio).toBe("9 / 16");
  await act(async () => root.unmount());
  root = createRoot(container);
  vi.restoreAllMocks();
  // Jedna kreacja z tego zlecenia już jest (w kolejce do rysowania) — zostają dwa puste kafelki.
  const withOne = { ...view, creatives: [{ ...view.creatives[0], id: "00000000-0000-4000-8000-0000000000f1", numer: 2, status: "queued", asset_id: null, versions: [], session_id: "o7" }, ...view.creatives] };
  await mount(stages, running, withOne);
  expect(pending()).toHaveLength(2);
});

it("kierunki są w dodatkowych ustawieniach, pokazujemy tylko wybrany i można zamówić nowe", async () => {
  const transport = await mount(ready);
  expect(container.querySelector(".own-angle-item")).toBeNull();
  await expandSettings();
  await pick("Kierunek", "Sierść na swetrze");
  const card = container.querySelector(".own-angle-item .own-angle")!;
  expect(card.textContent).toContain("Problem: Przed wyjściem sweter cały w kocich włosach.");
  expect(card.textContent).toContain("Odpowiedź produktu: Minuta z rękawicą i czysty sweter.");
  expect(card.textContent).toContain("Nagłówek: „Sierść na swetrze przed wyjściem?”");
  await click("Zaproponuj");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own)).toEqual([{ job: "angles" }]);
});

// Usunięcie angle'a wymaga uzasadnienia.
it("angle: usunięcie wymaga powodu (gotowy albo własny), powód idzie do aplikacji", async () => {
  const transport = await mount(ready);
  await expandSettings();
  await pick("Kierunek", "Sierść na swetrze");
  const remove = container.querySelector<HTMLButtonElement>('.own-angle-remove')!;
  expect(remove.getAttribute("aria-label")).toBe("Usuń angle „Sierść na swetrze”");
  await act(async () => { remove.click(); });
  expect(container.textContent).toContain("Dlaczego usuwasz?");
  expect(button("Usuń angle").disabled).toBe(true);
  await click("Zbyt podobny do innych");
  const input = container.querySelector<HTMLInputElement>('.own-angle-delete input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "znowu sweter"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Usuń angle");
  expect(posts(transport).filter(([url]: any) => url.includes("/own/angles/"))).toEqual([["/api/products/p1/own/angles/a-1/delete", { reason: "Zbyt podobny do innych — znowu sweter" }]]);
});

it("obietnice z opinii klientów: angle oznaczony do decyzji, a wyłączony przełącznik idzie w zleceniu", async () => {
  const own = { ...view, angles: [{ ...view.angles[0], z_opinii: true }] };
  const transport = await mount(ready, null, own);
  await expandSettings();
  await pick("Kierunek", "Sierść na swetrze");
  expect(container.querySelector(".own-angle-item .own-angle")!.textContent).toContain("Efekt z opinii klientów");
  const box = [...container.querySelectorAll<HTMLLabelElement>('.own-settings-body .own-check')].find(l => l.textContent?.includes("Efekty z opinii"))!.querySelector("input")!;
  expect(box.checked).toBe(true);
  await act(async () => { box.click(); });
  await click("Zaproponuj");
  await click("Generuj 3 kreacje");
  const jobs = posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own);
  expect(jobs[0]).toEqual({job:"angles",obietnice:false});
  expect(jobs[1]).toMatchObject({job:"concepts",source:"research",obietnice:false,angle_id:"a-1"});
});

it("podpowiedź kierunku: wpisany kierunek idzie do propozycji angle'i", async () => {
  const transport = await mount(ready);
  await expandSettings();
  await setText(container.querySelector<HTMLInputElement>('.own-direction-proposals input[type="text"]')!, "wypadanie włosów po myciu");
  await click("Zaproponuj");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own)).toEqual([{ job: "angles", podpowiedz: "wypadanie włosów po myciu" }]);
});

// Film UGC: przełącznik „Zdjęcia / Film”, osoba w filmie jako ustawienie reklamy, rolka w galerii z poprawką.
it("film: liczba, długość, osoba i wskazówki trafiają do zlecenia filmu", async () => {
  const transport = await mount(ready);
  await act(async () => { container.querySelector<HTMLInputElement>('input[value="film"]')!.click(); });
  await expandSettings();
  expect([...container.querySelectorAll(".own-setting-row > span:first-child")].map(s => s.textContent)).toContain("Osoba");
  expect(container.textContent).toContain("Seksowna młoda kobieta");
  expect(container.textContent).not.toContain("Oprawa");
  await choose("Liczba filmów", "2");
  await choose("Długość", "short");
  await pick("Osoba", "Seksowna młoda kobieta");
  await setText(container.querySelector<HTMLTextAreaElement>('.own-idea-field textarea')!, " Łazienka, golden retriever ");
  await click("Generuj 2 filmy");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own))
    .toEqual([{ job: "film", count: 2, length: "short", presenter: "seductive", notes: "Łazienka, golden retriever" }]);
});

it("gotowy film jest w galerii z odtwarzaczem, scenariuszem i poprawką bez rysowania od nowa", async () => {
  const F = "00000000-0000-4000-8000-0000000000f1", FK = "00000000-0000-4000-8000-0000000000f2";
  const film = { ...view,
    concepts: [{ id: F, generation_method: "own-ugc-film-v1", numer: 3, source: "research", medium: "wideo", angle: "Sucha łazienka", slogan: "Kąpiel bez potopu", copy_pl: { primary_text: "Post pod rolką" },
      produkcja: "0–3 s · pip: „No i oczywiście teraz musi się otrzepać.”", aspect: "9:16", warning: null, excluded: false, editorial: { film: { presenter_setting: "seductive", length: "standard" } } }],
    creatives: [{ id: FK, concept_id: F, numer: 3, status: "done", asset_id: "film-mp4", versions: [{ asset_id: "film-mp4" }], review: { ready: true, issues: [] }, error: null }],
    assets: [{ id: "film-mp4", mime_type: "video/mp4" }] };
  const transport = await mount(ready, null, film);
  expect(container.querySelector('article[aria-label="Kreacja 3"] video')).not.toBeNull();
  expect(container.textContent).toContain("Kąpiel bez potopu");
  expect(container.textContent).toContain("Scenariusz");
  expect(button("Narysuj ponownie")).toBeUndefined();
  await click("Popraw film");
  await act(async () => {
    const text = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Co poprawić w filmie"]')!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(text, "Zakończenie spokojniej");
    text.dispatchEvent(new Event('input', {bubbles:true}));
    const scope = container.querySelector<HTMLSelectElement>('select[aria-label="Zakres poprawki filmu"]')!;
    scope.value = "speech"; scope.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const send = [...container.querySelectorAll<HTMLButtonElement>(".own-panel button")].find(b => b.textContent?.trim() === "Popraw film")!;
  await act(async () => { send.click(); for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start")).map(([, body]: any) => body.own))
    .toEqual([{ job: "film_fix", creative_id: FK, text: "Zakończenie spokojniej", scope: "speech" }]);
});

it("film bez odsłuchu czeka w galerii: „Odsłuchałem — przyjmij” przyjmuje go po odsłuchu operatora", async () => {
  const F = "00000000-0000-4000-8000-0000000000f1", FK = "00000000-0000-4000-8000-0000000000f2";
  const film = { ...view,
    concepts: [{ id: F, generation_method: "own-ugc-film-v1", numer: 3, source: "research", medium: "wideo", angle: "Sucha łazienka", slogan: "Kąpiel bez potopu", copy_pl: { primary_text: "Post pod rolką" },
      produkcja: "0–5 s · pip: „[sighs] No i oczywiście teraz musi się otrzepać.”", aspect: "9:16", warning: null, excluded: false, editorial: { film: { presenter_setting: "seductive", length: "standard" } } }],
    creatives: [{ id: FK, concept_id: F, numer: 3, status: "done", asset_id: "film-mp4", versions: [{ asset_id: "film-mp4" }], review: { ready: false, issues: [], awaiting_listen: true }, error: null }],
    assets: [{ id: "film-mp4", mime_type: "video/mp4" }] };
  const transport = await mount(ready, null, film);
  expect(container.textContent).toContain("Czeka na odsłuch");
  expect(container.textContent).not.toContain("Do sprawdzenia");
  expect(container.textContent).toContain("nie słyszy głosu");
  await click("Odsłuchałem — przyjmij");
  expect(posts(transport).map(([url]: any) => url).filter((url: string) => url.endsWith("/listened"))).toEqual([`/api/products/p1/own/creatives/${FK}/listened`]);
});

it("film ze znaną wadą wymaga poprawy i odsłuch nie może go przyjąć", async () => {
  const F = "00000000-0000-4000-8000-0000000000f1", FK = "00000000-0000-4000-8000-0000000000f2";
  const film = { ...view,
    concepts: [{ id: F, generation_method: "own-ugc-film-v1", numer: 3, source: "research", medium: "wideo", angle: "Sucha łazienka", slogan: "Kąpiel bez potopu", copy_pl: { primary_text: "Post pod rolką" },
      produkcja: "0–5 s · pip: „[sighs] No i oczywiście teraz musi się otrzepać.”", aspect: "9:16", warning: null, excluded: false, editorial: { film: { presenter_setting: "seductive", length: "standard" } } }],
    creatives: [{ id: FK, concept_id: F, numer: 3, status: "done", asset_id: "film-mp4", versions: [{ asset_id: "film-mp4" }], review: { ready: false, issues: [], awaiting_listen: true, quality_blocked: true }, error: null }],
    assets: [{ id: "film-mp4", mime_type: "video/mp4" }] };
  const transport = await mount(ready, null, film);
  expect(container.textContent).toContain("Wymaga poprawy");
  expect(container.textContent).not.toContain("Odsłuchałem — przyjmij");
  // Ostatnie słowo ma człowiek: przyjęcie mimo uwag, uwagi zostają przy filmie.
  await click("Obejrzałem i odsłuchałem — przyjmij mimo uwag");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/listened"))).toEqual([[`/api/products/p1/own/creatives/${FK}/listened`, { despite_issues: true }]]);
});

// Bez przycisku „obejrzałam i przyjmuję”, który nie miał odpowiednika „nie przyjmuję”; uwaga jest na górze. Zdjęcie z uwagą po poprawce autora: plakietka „Uwagi AI”, bez przyjmowania.
it("zdjęcie z wadą po poprawce autora: plakietka „Uwagi AI” zamiast przyjmowania, uwaga po kliknięciu", async () => {
  const K = "00000000-0000-4000-8000-0000000000f3", KC = "00000000-0000-4000-8000-0000000000f4";
  const photo = { ...view,
    concepts: [{ id: K, generation_method: OWN_FAST_POLICY, numer: 4, source: "research", medium: "obraz", angle: "Rowery w sobotę", copy_pl: { headline: "", primary_text: "" }, aspect: "4:5", warning: null, excluded: false, editorial: {} }],
    creatives: [{ id: KC, concept_id: K, numer: 4, status: "done", asset_id: "photo-png", versions: [{ asset_id: "photo-png" }], review: { ready: false, issues: ["Po poprawce autora: łańcuch jak w motocyklu."], source: "opus-review-after" }, error: null }],
    assets: [{ id: "photo-png", mime_type: "image/png" }] };
  const transport = await mount(ready, null, photo);
  expect(container.textContent).not.toContain("Do sprawdzenia");
  expect(container.textContent).not.toContain("przyjmij mimo uwag");
  expect(container.textContent).not.toContain("łańcuch jak w motocyklu");
  const chip = container.querySelector<HTMLButtonElement>(".own-ai-notes")!;
  expect(chip.textContent).toContain("Uwagi AI");expect(chip.title).toContain("łańcuch jak w motocyklu");
  await click("Uwagi AI");
  expect(container.textContent).toContain("łańcuch jak w motocyklu");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/listened"))).toEqual([]);
});

it("film zatrzymany na limicie: obok „Wznów” jest „Zwiększ limit o 10 USD i wznów”", async () => {
  const session = { id: "o9", stage: "own", status: "partial", can_resume: true, can_extend_budget: true, message: "Zapisano wynik częściowy.", input: { options: { own: { job: "film" } } } };
  await mount([...ready, { key: "own", status: "partial", session_id: "o9", message: "Zapisano wynik częściowy." }], session);
  expect(button("Wznów z zapisanych danych")).toBeDefined();
  expect(button("Zwiększ limit o 10 USD i wznów")).toBeDefined();
});

// Anulowane potwierdzenie: zero zleceń, formularz bez zmian; zgoda — dokładnie jedno zlecenie z tym samym tekstem.
it("anulowanie potwierdzenia nie wysyła zlecenia i zostawia formularz; zgoda wysyła jedno", async () => {
  const transport = await mount(ready);
  await setText(container.querySelector<HTMLTextAreaElement>(".own-idea-field textarea")!, "Kot na swetrze przed wyjściem");
  vi.mocked(confirmGeneration).mockResolvedValueOnce(false);
  await click("Generuj 3 kreacje");
  expect(posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start"))).toHaveLength(0);
  expect(container.querySelector<HTMLTextAreaElement>(".own-idea-field textarea")!.value).toBe("Kot na swetrze przed wyjściem");
  await click("Generuj 3 kreacje");
  const sent = posts(transport).filter(([url]: any) => url.endsWith("/stages/own/start"));
  expect(sent).toHaveLength(1);
  expect(sent[0][1].own.portfolio).toEqual({ mode: "mix", notes: "", pomysl: { tresc: "Kot na swetrze przed wyjściem", hak: "", doslownie: false } });
  expect(vi.mocked(confirmGeneration).mock.calls.at(-1)![0]).toMatchObject({ title: "Wygenerować 3 kreacje?", ok: "Generuj 3 kreacje" });
});
