// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App, { ProductCatalogue } from "./App";
import { MoreMenu, StatusNote } from "./components/common";
import { Markdown } from "./components/markdown";
import { ResearchView } from "./components/research-brand";
import { StoreInbox } from "./components/mail";

// Układ panelu: etapy na liście, widok listy, jedna notatka stanu, menu „⋯”, research w dwóch panelach i poczta.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); };
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); await flush(); };
const buttons = () => [...container.querySelectorAll("button")];
const byText = (label: string) => buttons().find(item => item.textContent?.trim().startsWith(label))!;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); localStorage.clear(); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

const stage = (key: string, status: string, result?: any) => ({ key, status, result, session_id: `${key}-s` });
const ready = stage("supplier", "completed", { selected_product: { ready: true } });
const product = (id: string, stages: any[], extra: any = {}) => ({ id, name: `Produkt ${id}`, family: "", brand_name: "Marka", landing_page: "https://shop.example/p", share_url: "", created_at: "2026-10-07T10:00:00Z", stages, ...extra });
const products = [
  product("nowy", []),
  product("blad", [stage("supplier", "failed")]),
  product("research", [ready, stage("research", "running")]),
  product("sklep", [ready, stage("research", "completed"), stage("brand", "completed", { name: "Świdrek", approval: { status: "approved" } }), stage("own", "completed")],
    { markets: [{ id: "pl-PL", country: "PL", state: "done" }, { id: "fr-BE", country: "BE", state: "working" }, { id: "de-DE", country: "DE", state: "error" }] }),
  product("gotowy", [ready, stage("research", "completed"), stage("brand", "completed", { approval: { status: "approved" } }), stage("own", "completed")], { store_ready: true }),
];

// Lista produktów: tylko lista ze stałymi kolumnami i jeden rodzaj filtra (przycisk z opcjami i liczbami):
// Stan, Postęp, Oznaczenia, Źródło i kolejność; wyszukiwarka znajduje też naszą markę; filtry zostają po ponownym otwarciu.
const option = (label: string) => [...container.querySelectorAll(".filter-option")].find(item => item.querySelector(".filter-option-text")?.childNodes[0]?.textContent === label)! as HTMLElement;
const pills = () => [...container.querySelectorAll(".filter-menu > summary")].map(item => item.textContent);
const rowTitles = () => [...container.querySelectorAll(".product-row .row-title")].map(item => item.textContent);
const typeSearch = async (value: string) => {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Szukaj produktów"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await flush();
};
it("lista produktów: kolumny z nagłówkami, filtry jednego rodzaju z liczbami, kolejność, wyszukiwanie naszej marki i zapamiętane filtry", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ products }));
  await act(async () => { root.render(<ProductCatalogue onOpen={() => {}} onSearch={() => {}} />); });
  await flush();
  // Bez Bloczków i bez przełącznika widoku: zawsze lista z tym samym nagłówkiem kolumn.
  expect(container.querySelector(".product-card")).toBeNull();
  expect(container.querySelector('[aria-label="Widok listy"]')).toBeNull();
  expect([...container.querySelectorAll(".list-head > span")].map(item => item.textContent)).toEqual(["Produkt", "Nasza marka", "Wzorujemy się na", "Etapy", "Kraje", "Stan", "Akcja", "Do kampanii", ""]);
  expect(pills()).toEqual(["Stan", "Postęp", "Oznaczenia", "Źródło", "Według stanu"]);
  // Każdy produkt ma jeden stan; „Następny krok: …” bez pracy w toku też czeka na Ciebie (gotowy sklep czeka na Stronę marki).
  expect(["Błąd", "Czeka na Ciebie", "Generuje się", "Bez zadań"].map(label => option(label).querySelector(".filter-count")?.textContent)).toEqual(["1", "3", "1", "0"]);
  expect([...container.querySelectorAll("h2.catalogue-group")].map(item => item.textContent)).toEqual(["Błąd 1", "Czeka na Ciebie 3", "Generuje się 1"]);
  expect(rowTitles()).toEqual(["Produkt blad", "Produkt nowy", "Produkt sklep", "Produkt gotowy", "Produkt research"]);
  // Kolumny: nasza marka i marka, na której się wzorujemy, osobno; stan i akcja zawsze w swoich kolumnach.
  const row = (name: string) => [...container.querySelectorAll(".product-row")].find(item => item.querySelector(".row-title")?.textContent === name)!;
  expect(row("Produkt sklep").querySelector('[data-col="brand"]')?.textContent).toBe("Świdrek");
  expect(row("Produkt sklep").querySelector('[data-col="competitor"]')?.textContent).toBe("Marka");
  expect(row("Produkt nowy").querySelector('[data-col="brand"]')?.textContent).toBe("—");
  // Kraje: flagi emoji w stałej kolumnie, przy Belgii kod języka, kropka i podpowiedź ze stanem pracy rynku.
  const flags = [...row("Produkt sklep").querySelectorAll('[data-col="markets"] .market-flag')];
  expect(flags.map(item => [item.querySelector(".market-flag-emoji")?.textContent, item.querySelector("small")?.textContent ?? null, item.getAttribute("data-state"), !!item.querySelector("i")]))
    .toEqual([["🇵🇱", null, "done", true], ["🇧🇪", "FR", "working", true], ["🇩🇪", null, "error", true]]);
  expect(flags.map(item => item.getAttribute("title"))).toEqual(["pl-PL: Gotowe", "fr-BE: Generuje się", "de-DE: Błąd"]);
  expect(row("Produkt nowy").querySelector('[data-col="markets"]')?.textContent).toBe("—");
  expect(row("Produkt sklep").querySelector(".row-status")?.textContent).toBe("Następny krok: Nasz sklep");
  expect(row("Produkt blad").querySelector(".row-status")?.getAttribute("data-status")).toBe("error");
  expect(row("Produkt blad").querySelector('[data-col="action"]')?.textContent?.trim()).toBe("Wznów");
  expect(row("Produkt blad").textContent).not.toMatch(/temu|Reklama aktywna/);
  expect([...row("Produkt nowy").querySelectorAll(".stage-track li")].map(item => item.getAttribute("title"))).toEqual(["Reklamy konkurencji: do zrobienia", "Sklep konkurencji: do zrobienia", "AliExpress: czeka na poprzedni etap", "Research: czeka na poprzedni etap", "Marka: czeka na poprzedni etap", "Nasze reklamy: czeka na poprzedni etap", "Nasz sklep: czeka na poprzedni etap", "Strona FB: czeka na poprzedni etap", "Kampania: czeka na poprzedni etap"]);
  // Stan: kilka naraz („lub”), w przycisku pierwszy wybór i liczba pozostałych.
  await click(option("Błąd"));
  await click(option("Generuje się"));
  expect(rowTitles()).toEqual(["Produkt blad", "Produkt research"]);
  expect(pills()[0]).toBe("Stan: Błąd +1");
  await click(option("Błąd"));
  await click(option("Generuje się"));
  // Postęp: produkty, które mają gotowe wszystkie zaznaczone elementy.
  expect(["Dostawca wybrany", "Research zrobiony", "Sklep gotowy", "Strona FB gotowa"].map(label => option(label).querySelector(".filter-count")?.textContent)).toEqual(["3", "2", "1", "0"]);
  await click(option("Research zrobiony"));
  expect(rowTitles()).toEqual(["Produkt sklep", "Produkt gotowy"]);
  await click(option("Sklep gotowy"));
  expect(rowTitles()).toEqual(["Produkt gotowy"]);
  expect(pills()[1]).toBe("Postęp: Research zrobiony +1");
  await click(byText("Wyczyść filtry"));
  expect(rowTitles()).toHaveLength(5);
  // Kolejność: nazwa A–Z bez grup, zapamiętana.
  await click(option("Nazwa A–Z"));
  expect(container.querySelector("h2.catalogue-group")).toBeNull();
  expect(rowTitles()).toEqual(["Produkt blad", "Produkt gotowy", "Produkt nowy", "Produkt research", "Produkt sklep"]);
  expect(localStorage.getItem("produkty-kolejnosc")).toBe("name");
  await click(option("Według stanu"));
  // Wyszukiwarka: nasza marka bez polskich znaków, marka konkurencji i sklep źródłowy.
  await typeSearch("swidrek");
  expect(rowTitles()).toEqual(["Produkt sklep"]);
  await typeSearch("shop.example nowy");
  expect(rowTitles()).toEqual(["Produkt nowy"]);
  await click(byText("Wyczyść filtry"));
  expect(rowTitles()).toHaveLength(5);
  // Linki i „Usuń” są w menu „⋯”.
  const menu = container.querySelector(".product-row .more-menu")!;
  expect(menu.querySelector('a[href="https://shop.example/p"]')?.textContent).toContain("Sklep konkurencji");
  expect([...menu.querySelectorAll("button")].map(item => item.textContent?.trim())).toEqual(["Usuń"]);
  // Pominięte i usunięte to osobne listy w „⋯” obok filtrów.
  await click([...container.querySelectorAll(".catalogue-more button")].find(item => item.textContent === "Usunięte")!);
  expect(container.querySelector("h1")?.textContent).toBe("Usunięte produkty");
  expect(transport.mock.calls.some(([url]) => String(url) === "/api/products?deleted=1")).toBe(true);
  expect(transport.mock.calls.every(([, init]) => (init?.method ?? "GET") === "GET")).toBe(true);
  await click(byText("Wróć do produktów"));
  await click(option("Błąd"));
  // Filtry wracają po ponownym otwarciu listy (np. po wizycie w Kampaniach).
  await act(async () => root.unmount());
  root = createRoot(container);
  await act(async () => { root.render(<ProductCatalogue onOpen={() => {}} onSearch={() => {}} />); });
  await flush();
  expect(rowTitles()).toEqual(["Produkt blad"]);
  expect(pills()[0]).toBe("Stan: Błąd");
});

// Produkt otwiera się obok listy: lista zwęża się do kolumny z zaznaczoną pozycją, filtry są te same.
it("wąska lista obok otwartego produktu: zaznaczony produkt, stan w jednej linii, te same filtry", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ products: products.map(item => item.id === "sklep" ? { ...item, pinned_at: "2026-10-27T10:00:00Z" } : item) }));
  const opened = vi.fn();
  await act(async () => { root.render(<ProductCatalogue onOpen={opened} onSearch={() => {}} selectedId="research" />); });
  await flush();
  expect(container.querySelector(".product-row")).toBeNull();
  expect(container.querySelector(".list-head")).toBeNull();
  const item = (name: string) => [...container.querySelectorAll(".product-item")].find(element => element.querySelector(".card-title")?.textContent === name)!;
  expect(item("Produkt research").getAttribute("aria-current")).toBe("true");
  expect(item("Produkt research").querySelector(".item-status")?.textContent).toBe("Research · w toku");
  expect(item("Produkt blad").getAttribute("data-status")).toBe("error");
  // Przypięte w osobnej grupie na górze.
  expect(container.querySelector(".catalogue-pinned .card-title")?.textContent).toBe("Produkt sklep");
  expect(pills()).toEqual(["Stan", "Postęp", "Oznaczenia", "Źródło", "Według stanu"]);
  await click(option("Błąd"));
  expect([...container.querySelectorAll(".product-item .card-title")].map(element => element.textContent)).toEqual(["Produkt blad"]);
  await click(item("Produkt blad"));
  expect(opened).toHaveBeenCalledWith("blad", "supplier");
});

// Lista się nie chowa: bez przycisku i bez ustawienia.
const listToggles = () => [...container.querySelectorAll("button, summary, a")].filter(item =>
  /listę produktów|całą szerokość/i.test(`${item.getAttribute("aria-label") ?? ""} ${item.getAttribute("title") ?? ""} ${item.textContent ?? ""}`) || item.querySelector('[class*="lucide-panel-left"]'));
const appFetch = () => vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
  const url = String(input);
  if (url === "/api/me") return Response.json({ authenticated: true });
  if (url === "/api/products") return Response.json({ products });
  const opened = products.find(item => url === `/api/products/${item.id}`);
  if (opened) return Response.json({ product: opened, stages: [], sessions: [], assets: [] });
  return Response.json({});
});
const openedName = () => container.querySelector(".product-panel .product-bar h1")?.textContent;

it("aplikacja: produkt otwiera się obok listy, przełącza z wąskiej listy, a po zamknięciu lista wraca z tymi samymi filtrami, zaznaczeniem i miejscem", async () => {
  window.location.hash = "#/";
  appFetch();
  await act(async () => { root.render(<App />); });
  await flush();
  // Szeroka lista: filtry, przyciski i „⋯” w jednym pasie z wyszukiwarką; „⋯” na końcu, za „Szukaj z AI”.
  const head = container.querySelector(".catalogue:not([data-compact]) .catalogue-head")!;
  expect(head.querySelector('[role="group"][aria-label="Filtry"]')).not.toBeNull();
  expect([...head.querySelectorAll(".catalogue-actions > *")].map(item => item.getAttribute("aria-label") ?? item.querySelector("summary")?.getAttribute("aria-label")))
    .toEqual(["Dodaj własny produkt", "Szukaj z AI", "Pominięte i usunięte"]);
  await click(option("Czeka na Ciebie"));
  const list = container.querySelector<HTMLElement>(".catalogue")!;
  list.scrollTop = 140;
  await click([...container.querySelectorAll(".product-row .row-title")].find(item => item.textContent === "Produkt nowy")!);
  await flush();
  expect(window.location.hash).toBe("#/products/nowy/supplier");
  expect(container.querySelector(".products-split")?.hasAttribute("data-open")).toBe(true);
  expect(container.querySelector('.product-item[aria-current="true"] .card-title')?.textContent).toBe("Produkt nowy");
  // Ekran produktu to osobny plik (podział paczki) — dochodzi chwilę po kliknięciu.
  await vi.waitFor(() => expect(openedName()).toBe("Produkt nowy"), { timeout: 5000 });
  // Wąska lista bez zmian: tytuł z małymi przyciskami, pod nimi wyszukiwarka, niżej filtry z „⋯” na końcu.
  const compact = container.querySelector(".catalogue[data-compact] .catalogue-toolbar")!;
  expect([...compact.children].map(item => item.className)).toEqual(["catalogue-head", "catalogue-filters"]);
  expect(compact.querySelector(".catalogue-filters > .catalogue-more")).not.toBeNull();
  expect(listToggles()).toEqual([]);
  // Inny produkt z wąskiej listy: lista ta sama (z filtrem), zmienia się tylko zaznaczenie i prawy panel.
  await click(container.querySelector(".catalogue[data-compact] .product-item:not([aria-current]) .card-title")!.closest(".product-item")!);
  await vi.waitFor(() => expect(openedName()).toBe("Produkt sklep"), { timeout: 5000 });
  expect(window.location.hash).toBe("#/products/sklep/page");
  expect(container.querySelector('.product-item[aria-current="true"] .card-title')?.textContent).toBe("Produkt sklep");
  expect(container.querySelector(".catalogue")).toBe(list);
  expect(pills()[0]).toBe("Stan: Czeka na Ciebie");
  expect(listToggles()).toEqual([]);
  await click(container.querySelector('button[aria-label="Zamknij produkt"]')!);
  await flush();
  expect(window.location.hash).toBe("#/");
  expect(container.querySelector(".product-panel")).toBeNull();
  expect(container.querySelector(".catalogue")).toBe(list);
  expect(list.scrollTop).toBe(140);
  expect(pills()[0]).toBe("Stan: Czeka na Ciebie");
  expect(container.querySelector(".product-row[data-last] .row-title")?.textContent).toBe("Produkt sklep");
});

it("wejście adresem produktu: dawne „produkt na całą szerokość” nie chowa listy, lista obok z zaznaczonym produktem", async () => {
  localStorage.setItem("produkty-lista-ukryta", "1");
  window.location.hash = "#/products/blad/supplier";
  appFetch();
  await act(async () => { root.render(<App />); });
  await flush();
  await vi.waitFor(() => expect(openedName()).toBe("Produkt blad"), { timeout: 5000 });
  const split = container.querySelector(".products-split")!;
  expect(split.hasAttribute("data-open")).toBe(true);
  expect([...split.children].map(item => item.className)).toEqual(["page catalogue", "product-panel"]);
  expect(container.querySelector('.catalogue[data-compact] .product-item[aria-current="true"] .card-title')?.textContent).toBe("Produkt blad");
  expect(listToggles()).toEqual([]);
  // Menu „⋯” produktu też bez chowania listy.
  container.querySelector<HTMLDetailsElement>(".product-bar .more-menu")!.open = true;
  await flush();
  expect(listToggles()).toEqual([]);
  // Zmiana adresu na inny produkt (np. link) przełącza prawy panel, lista zostaje.
  const list = container.querySelector(".catalogue");
  await act(async () => { window.location.hash = "#/products/gotowy/page"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await vi.waitFor(() => expect(openedName()).toBe("Produkt gotowy"), { timeout: 5000 });
  expect(container.querySelector(".catalogue")).toBe(list);
  expect(container.querySelector('.product-item[aria-current="true"] .card-title')?.textContent).toBe("Produkt gotowy");
});

it("StatusNote: krótki tytuł i opis, rola alertu tylko dla błędu i ostrzeżenia, szczegóły i akcje w wierszu", async () => {
  const onRetry = vi.fn();
  await act(async () => { root.render(<>
    <StatusNote tone="error" title="Nie udało się" details="Szczegół techniczny" actions={<button onClick={onRetry}>Wznów</button>}>Jedno zdanie.</StatusNote>
    <StatusNote tone="running" title="Trwa praca" />
  </>); });
  const [error, running] = [...container.querySelectorAll(".status-note")];
  expect(error.getAttribute("role")).toBe("alert");
  expect(error.getAttribute("data-tone")).toBe("error");
  expect(error.querySelector(".status-note-text")?.textContent).toBe("Jedno zdanie.");
  expect(error.querySelector("details summary")?.textContent).toBe("Szczegóły");
  expect(error.querySelector("details")?.textContent).toContain("Szczegół techniczny");
  await click(byText("Wznów"));
  expect(onRetry).toHaveBeenCalled();
  expect(running.getAttribute("role")).toBe("status");
  expect(running.querySelector(".animate-spin")).not.toBeNull();
});

it("menu „⋯” zamyka się kliknięciem obok i klawiszem Escape", async () => {
  await act(async () => { root.render(<><MoreMenu label="Akcje"><button>Usuń</button></MoreMenu><p id="obok">obok</p></>); });
  const menu = container.querySelector<HTMLDetailsElement>(".more-menu")!;
  menu.open = true;
  await act(async () => { container.querySelector("#obok")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); });
  expect(menu.open).toBe(false);
  menu.open = true;
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  expect(menu.open).toBe(false);
});

it("Markdown dokumentu: nagłówki, listy, tabela i pogrubienia jako elementy, bez wykonywania HTML", async () => {
  await act(async () => { root.render(<Markdown text={"## Raport\n\nTekst **ważny** i *ważniejszy*.\n\n- jeden\n- dwa\n\n| Cecha | Wartość |\n|---|---|\n| Moc | 120 W |\n\n<img src=x onerror=alert(1)>"} />); });
  expect(container.querySelector("h4")?.textContent).toBe("Raport");
  expect(container.querySelector("strong")?.textContent).toBe("ważny");
  expect(container.querySelector("em")?.textContent).toBe("ważniejszy");
  expect([...container.querySelectorAll("li")].map(item => item.textContent)).toEqual(["jeden", "dwa"]);
  expect([...container.querySelectorAll("td")].map(item => item.textContent)).toEqual(["Moc", "120 W"]);
  expect(container.querySelector("img")).toBeNull();
  expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
});

it("research w dwóch panelach: menu dokumentów bez promptu, fakty jako nawigacja, dokument w prawym panelu", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => String(input) === "/api/assets/d1"
    ? new Response("## Raport z badania\n\nKlienci pompują opony.", { headers: { "content-type": "text/markdown" } })
    : Response.json({ screens: [] }));
  const result = { documents: { raport_asset_id: "d1", awatar_asset_id: "d2", prompt_asset_id: "p1" }, key_facts: { audience: "Kierowcy", pains: ["Brak kompresora"] } };
  await act(async () => { root.render(<ResearchView result={result} step={0} running={false} productId="p1" screens />); });
  await flush();
  // Jedno menu: widoki wyniku, dokumenty i Twoje screeny — bez listy kotwic do każdego faktu.
  const menu = container.querySelector('nav[aria-label="Research"]')!;
  expect([...menu.querySelectorAll("button")].map(item => item.textContent)).toEqual(["Kluczowe fakty", "Budowa produktu", "Raport z researchu", "Karta awatara", "Screeny do researchu"]);
  expect(container.textContent).not.toContain("Prompt");
  expect(container.querySelector(".pane-main")?.textContent).toContain("Kierowcy");
  await click(byText("Raport z researchu"));
  expect(container.querySelector(".pane-main .doc-view h4")?.textContent).toBe("Raport z badania");
  expect(container.querySelector(".pane-main")?.textContent).toContain("Klienci pompują opony.");
  expect(container.querySelector('.doc-view a[href="/api/assets/d1"]')).not.toBeNull();
  expect(transport.mock.calls.some(([url]) => String(url) === "/api/assets/p1")).toBe(false);
  await click(byText("Screeny do researchu"));
  expect(container.querySelector('[aria-label="Twoje materiały do researchu"]')?.closest("[hidden]")).toBeNull();
});

it("poczta: lista po lewej, wybrana wiadomość z odpowiedzią po prawej", async () => {
  const message = { id: "m1", subject: "Pytanie o dostawę", sender: "anna@example.com", recipient: "kontakt@sklep.example", domain: "sklep.example", direction: "in", state: "received", created_at: "2026-10-11T10:00:00Z", contact_email: "kontakt@sklep.example", body: "Ile trwa dostawa?", attachments: [] };
  const call = vi.fn(async (body: any) => body.action === "inbox_list" ? { messages: [message] } : { message });
  await act(async () => { root.render(<StoreInbox call={call} />); });
  await flush();
  expect(container.querySelector(".pane-side .mail-list")?.textContent).toContain("Pytanie o dostawę");
  expect(container.querySelector(".pane-main")?.textContent).toContain("Wybierz wiadomość z listy.");
  await click(container.querySelector(".mail-list button")!);
  expect(call).toHaveBeenCalledWith({ action: "inbox_read", message_id: "m1" });
  expect(container.querySelector(".pane-main .mail-body")?.textContent).toBe("Ile trwa dostawa?");
  expect(container.querySelector(".pane-main textarea")).not.toBeNull();
  expect(container.querySelector('.mail-list button[aria-current="true"]')).not.toBeNull();
});
