// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductMarkets, type ProductMarketsView } from "./components/product-markets";
import { loadMarkets } from "./lib/market";
import type { FinaleView } from "./lib/finale";

// Kraje produktu (po dodaniu rynków system po kolei uzupełnia brakujące): flagi w pasku produktu otwierają listę krajów ze stanem reklam, sklepu i kampanii oraz
// tym, co zostaje dla człowieka; „Dodaj kraje” z potwierdzeniem (co powstanie, rynek główny bez zmian, koszt na kraj). Na górze finał
// produktu: „Opublikuj” i „Uruchom kampanię”, każdy z jedną linią stanu i krótkimi brakami.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const profile = (id: string, kraj: string, jezyk: string, currency: string) => ({ id, version: 1, country: id.slice(3), content_locale: id, language: id.slice(0, 2), currency, path: id.toLowerCase(), pl: { kraj, w_kraju: "", jezyk, po: "" } });
const profiles = [profile("pl-PL", "Polska", "polski", "PLN"), profile("de-DE", "Niemcy", "niemiecki", "EUR"), profile("cs-CZ", "Czechy", "czeski", "CZK"), profile("it-IT", "Włochy", "włoski", "EUR")];
const setting = { market_id: "pl-PL", market_ids: ["pl-PL"], revision: 1, label: "Polska · polski · PLN", profile: profiles[0] };
const ads = (o: Partial<ProductMarketsView["markets"][0]["ads"]> = {}) => ({ total: 3, done: 0, working: 0, missing: 0, waiting: 0, refused: 0, stopped: 0, works: [], ...o });
const paused = { id: "l1", campaign_id: "120000000101", budgets: { image: 5000 }, daily_budget: 5000, created_at: "2026-11-04T09:00:00Z" };
const finaleView: FinaleView = {
  product_id: "p1",
  publish: { consent: null, missing: [], missing_text: [], can: true, now: [{ build_id: "b-pl", market_id: "pl-PL" }, { build_id: "b-de", market_id: "de-DE" }], live: [], later: ["it-IT"], problems: [] },
  campaign: { auto: true, currency: "PLN", missing: ["creatives"], paused: [{ market_id: "pl-PL", ...paused }],
    markets: [{ market_id: "pl-PL", state: "paused", reason: null, at: null, favorites: 2, creatives: 3, launch: paused }, { market_id: "de-DE", state: "creatives", reason: null, at: null, favorites: 0, creatives: 2, launch: null }] },
};
const view: ProductMarketsView = {
  product_id: "p1", main: "pl-PL", auto: true, estimate: { creatives: 1, own: 1, translations: 15, usd: 4.5 }, finale: finaleView,
  markets: [
    { id: "pl-PL", name: "Polska", main: true, auto_fill: false, removable: false, store_problem: null, ads: ads({ done: 3 }),
      store: { state: "live", reason: null, url: "https://ogrzewka.example/", live: true }, campaign: { state: "paused", reason: null }, todo: [] },
    { id: "de-DE", name: "Niemcy", main: false, auto_fill: true, removable: false, store_problem: null,
      ads: ads({ done: 1, working: 1, refused: 1, works: [{ key: "k1", stage: "creatives", label: "Kopie reklam konkurencji (2)", state: "refused", reason: "Wybrana reklama nie należy do pobranych reklam konkurencji.", session_id: null }] }),
      store: { state: "awaiting_publish", reason: null, url: "https://ogrzewka.example/de-de/", live: false }, campaign: { state: "creatives", reason: null },
      todo: [{ area: "ads", text: "1 praca reklam nie ruszyła — sprawdź powód i kliknij „Ponów”." }, { area: "campaign", text: "Wybierz kreacje do kampanii (Niemcy) — serduszko przy reklamach.", action: "creatives" },
        { area: "campaign", text: "Kampania nie powstała po 3 próbach: odmowa Meta", action: "resume_campaign" }] },
  ],
  available: [{ id: "cs-CZ", name: "Czechy", store_problem: null }, { id: "it-IT", name: "Włochy", store_problem: "Sklep na rynek Włochy nie ma jeszcze maili zamówień w języku włoski." }],
};
let reads: string[], posts: any[], finalePosts: any[], current: ProductMarketsView, publishResult: any, addFails: boolean;
beforeEach(async () => {
  host = document.createElement("div"); document.body.append(host); root = createRoot(host); reads = []; posts = []; finalePosts = []; current = view;
  publishResult = { published: ["pl-PL", "de-DE"], waiting: [], refused: [] }; addFails = false;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/markets") return Response.json({ profiles, setting });
    if (url === "/api/products/p1/finale") { const body = JSON.parse(String(init!.body)); finalePosts.push(body);
      const problems = [...publishResult.waiting.map((m: string) => ({ market_id: m, build_id: `b-${m}`, state: "waiting", reason: "Stripe: konto nie przyjmuje płatności live.", attempts: 1 })),
        ...publishResult.refused.map((m: string) => ({ market_id: m, build_id: `b-${m}`, state: "refused", reason: "Domena nie odpowiada.", attempts: 3 }))];
      return Response.json({ ...finaleView, publish: { ...finaleView.publish, problems }, result: body.action === "launch" ? (body.after_promo ? [{ market_id: "pl-PL", started: false, queued: true, at: "2026-11-13T11:27:00Z", error: null }] : [{ market_id: "pl-PL", started: true, error: null }]) : body.action === "publish" ? publishResult : null }); }
    // Serwer: po dodaniu Czech odczyt listy też je pokazuje.
    if (init?.method === "POST") { const body = JSON.parse(String(init.body)); posts.push(body);
      if (body.action === "add" && addFails) return Response.json({ error: "Ten produkt jest usunięty. Przywróć go, żeby dodać kraje." }, { status: 409 });
      if (body.action === "add") current = { ...view, markets: [...view.markets, { ...view.markets[1], id: "cs-CZ", name: "Czechy", ads: ads({ working: 2, missing: 1 }), todo: [] }], available: [view.available[1]] };
      return Response.json({ ...current, added: body.action === "add" ? ["cs-CZ"] : [], started: body.action === "add" ? 2 : 0 }); }
    reads.push(url);
    return Response.json(current);
  });
  await loadMarkets();
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.querySelectorAll(".app-confirm").forEach((n) => n.remove()); vi.restoreAllMocks(); });
const markets = [{ id: "pl-PL", country: "PL", state: "done" as const }, { id: "de-DE", country: "DE", state: "working" as const }];
const opened: { tab: string; market?: string }[] = [];
const mount = async () => { await act(async () => { root.render(<ProductMarkets productId="p1" markets={markets} onOpen={(tab, market) => opened.push({ tab, market })} />); }); await act(flush); };
const open = async () => { const menu = host.querySelector<HTMLDetailsElement>(".product-markets details")!; await act(async () => { menu.open = true; menu.dispatchEvent(new Event("toggle")); }); await act(flush); };
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.startsWith(text))!;

it("lista krajów czyta się dopiero po otwarciu: stan reklam, sklepu i kampanii, co zostaje dla Ciebie", async () => {
  await mount();
  // Zamknięta lista: same flagi produktu, bez odczytu krajów.
  expect([...host.querySelectorAll(".product-markets summary .market-flag")].map((f) => f.getAttribute("title"))).toEqual(["Polska: Gotowe", "Niemcy: Generuje się"]);
  expect(reads).toEqual([]);
  await open();
  expect(reads).toEqual(["/api/products/p1/markets"]);
  expect(host.querySelector(".product-markets-head")?.textContent).toContain("Rynek główny: Polska — zostaje bez zmian");
  const [pl, de] = [...host.querySelectorAll<HTMLElement>(".product-market")];
  expect(pl.textContent).toContain("rynek główny");
  expect(pl.textContent).toContain("Źródło dla pozostałych krajów: 3 prace z gotowymi reklamami");
  expect(pl.querySelector("a")?.getAttribute("href")).toBe("https://ogrzewka.example/");
  expect(de.querySelector(".product-market-facts")?.textContent).toBe("Reklamy1 z 3 gotowe · 1 w toku · 1 nie ruszyłoSklepCzeka na „Opublikuj”KampaniaCzeka na wybór kreacji");
  // Dla Ciebie: bez publikacji wersji i tworzenia kampanii — wybór kreacji i stany po wyczerpaniu prób.
  expect([...de.querySelectorAll(".product-market-todo li")].map((li) => li.textContent)).toEqual([
    "1 praca reklam nie ruszyła — sprawdź powód i kliknij „Ponów”. Reklamy →",
    "Wybierz kreacje do kampanii (Niemcy) — serduszko przy reklamach. Reklamy →",
    "Kampania nie powstała po 3 próbach: odmowa Meta Wznów"]);
  expect(de.querySelector(".product-market-works")?.textContent).toContain("Kopie reklam konkurencji (2) — Nie ruszyła: Wybrana reklama nie należy do pobranych reklam konkurencji.");
  // „Wznów” kampanii po wyczerpaniu prób idzie do finału produktu.
  await act(async () => { [...de.querySelectorAll<HTMLButtonElement>(".product-market-todo button")][2].click(); }); await act(flush);
  expect(finalePosts).toEqual([{ action: "resume", kind: "campaign", market_id: "de-DE" }]);
  // Przejście do Reklam kraju (wybór kreacji) zamyka listę; „Ponów” wysyła ponowienie kraju.
  await act(async () => { [...host.querySelectorAll<HTMLElement>(".product-market")][1].querySelectorAll<HTMLButtonElement>(".product-market-todo button")[1].click(); }); await act(flush);
  expect(opened.at(-1)).toEqual({ tab: "creatives", market: "de-DE" });
  expect(host.querySelector<HTMLDetailsElement>(".product-markets details")!.open).toBe(false);
  await open();
  await act(async () => { button("Ponów").click(); }); await act(flush);
  expect(posts).toEqual([{ action: "retry", market_id: "de-DE" }]);
});

// „Własne” w kraju: stan „Na Twoje polecenie” i „Zrób Własne”.
it("„Własne” w kraju czekają na „Zrób Własne”: licznik przy kraju, potwierdzenie z kosztem, jedna praca na kliknięcie", async () => {
  current = { ...view, estimate: { ...view.estimate, own_usd: 12 }, markets: [view.markets[0], { ...view.markets[1], todo: [],
    ads: ads({ done: 1, manual: 2, works: [{ key: "translate:k1", stage: "own", label: "Własna 3 (tłumaczenie)", state: "manual", reason: null, session_id: null }] }) }] };
  await mount(); await open();
  const de = [...host.querySelectorAll<HTMLElement>(".product-market")][1];
  expect(de.querySelector(".product-market-facts dd")?.textContent).toBe("1 z 3 gotowe · 2 „Własnych” na Twoje polecenie");
  await act(async () => { button("Zrób Własne (2)").click(); }); await act(flush);
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")?.textContent).toBe("Zrobić „Własne”: Niemcy?");
  expect(dialog.textContent).toContain("najpierw tłumaczenia 1:1 ulubionych z kraju głównego");
  expect(dialog.textContent).toContain("prace od zera do ok. 12,00 USD");
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(posts).toEqual([{ action: "own", market_id: "de-DE" }]);
});

it("„Dodaj kraje”: potwierdzenie mówi, co powstanie, że rynek główny zostaje i ile kosztuje; zapis dodaje kraje", async () => {
  await mount(); await open();
  const options = [...host.querySelectorAll<HTMLButtonElement>(".product-markets .filter-option")];
  expect(options.map((o) => o.querySelector(".filter-option-text")?.textContent)).toEqual(["🇨🇿 Czechyczeski · CZK", "🇮🇹 Włochywłoski · EUR · sklep jeszcze bez obsługi"]);
  expect(button("Dodaj kraje").disabled).toBe(true);
  await act(async () => { options[0].click(); }); await act(flush);
  await act(async () => { button("Dodaj 1 kraj").click(); }); await act(flush);
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")?.textContent).toBe("Dodać 1 kraj: 🇨🇿 Czechy?");
  expect(dialog.textContent).toContain("Polska (rynek główny) zostaje bez zmian — nic w nim nie powstaje od nowa ani nie jest nadpisywane.");
  // Same ruszają tylko kopie reklam wybranych serduszkiem w kraju głównym; „Własne” — na „Zrób Własne”.
  expect(dialog.textContent).toContain("W języku każdego kraju: 1 ulubiona kopia reklamy konkurencji (ta sama reklama w języku kraju) — z serduszkiem jak w kraju głównym.");
  expect(dialog.textContent).toContain("Na Twoje polecenie: „Zrób Własne” przy kraju (15 ulubionych przetłumaczonych 1:1, 1 praca od zera (film)).");
  expect(dialog.textContent).toContain("ok. 4,50 USD na kraj za kopie (tyle kosztowały ich filmy w kraju głównym), razem ok. 4,50 USD.");
  expect(host.querySelector(".market-select-foot span")?.textContent).toBe("Nowe kraje dostaną po kolei kopie reklam wybranych w kraju głównym (1 na kraj); „Własne” na Twoje polecenie.");
  expect(dialog.textContent).toContain("Po „Opublikuj” wersja kraju publikuje się sama; kampania kraju powstaje wstrzymana i rusza dopiero po „Uruchom kampanię”.");
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(posts).toEqual([{ action: "add", market_ids: ["cs-CZ"] }]);
  expect(host.querySelector(".product-markets-notice")?.textContent).toBe("Dodano: Czechy. Ruszyło od razu: 2 prace; reszta po kolei.");
  expect([...host.querySelectorAll(".product-market")].map((s) => s.getAttribute("aria-label"))).toEqual(["Polska", "Niemcy", "Czechy"]);
});

it("Finał: „Opublikuj” i „Uruchom kampanię” — jedna linia stanu i krótkie braki; potwierdzenia mówią, co teraz, co potem samo i ile dziennie", async () => {
  await mount(); await open();
  const box = host.querySelector<HTMLElement>(".product-finale")!;
  const rows = [...box.querySelectorAll(".product-finale-row")].map((r) => r.querySelector(".product-finale-text")!.textContent!.replace(/\s/g, " "));
  expect(rows).toEqual(["SklepGotowe: Polska, Niemcy · potem same: Włochy", "KampaniaWstrzymane: Polska · 50 zł dziennie" + "kreacje: Niemcy"]);
  await act(async () => { button("Opublikuj").click(); }); await act(flush);
  let dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Opublikować sklep?");
  expect(dialog.textContent).toContain("Włączasz sprzedaż: prawdziwe płatności Stripe");
  // Jedna nazwa w całej aplikacji: przycisk i zgoda w oknie to „Opublikuj”.
  expect(dialog.querySelector(".app-confirm-yes")!.textContent).toBe("Opublikuj");
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(finalePosts).toEqual([{ action: "publish" }]);
  // Budżet przed startem: bez osobnych „Budżety” — kraj, budżet do poprawy i suma w samym oknie „Uruchom kampanię”.
  expect([...box.querySelectorAll("button")].some((b) => b.textContent === "Budżety")).toBe(false);
  await act(async () => { button("Uruchom kampanię").click(); }); await act(flush);
  dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Uruchomić kampanię: Polska?");
  const input = dialog.querySelector<HTMLInputElement>(".launch-budget input")!;
  expect(input.value).toBe("50");
  expect(document.activeElement).toBe(input);
  const total = () => dialog.querySelector(".launch-budget-total")!.textContent!.replace(/\s/g, " ");
  expect(total()).toBe("Razem50 zł dziennie");
  const type = async (v: string) => act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, v); input.dispatchEvent(new Event("input", { bubbles: true })); });
  // Za mała kwota: pole czerwone, podpowiedź z granicami, „Uruchom” nieaktywne.
  await type("2");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(dialog.querySelector(".launch-confirm-note")!.textContent!.replace(/\s/g, " ")).toBe("Budżet dzienny od 3,70 zł do 20 000 zł.");
  expect(dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.disabled).toBe(true);
  await type("70");
  expect(total()).toBe("Razem70 zł dziennie");
  expect(dialog.querySelector(".launch-confirm-note")!.textContent).toBe("Nowe kraje powstaną wstrzymane — uruchomisz je osobno.");
  // Esc zamyka bez startu; ponowne otwarcie zaczyna od budżetu kampanii.
  await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); }); await act(flush);
  expect(document.querySelector(".app-confirm")).toBeNull();
  expect(finalePosts).toHaveLength(1);
  await act(async () => { button("Uruchom kampanię").click(); }); await act(flush);
  dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector<HTMLInputElement>(".launch-budget input")!.value).toBe("50");
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(dialog.querySelector(".launch-budget input"), "70"); dialog.querySelector(".launch-budget input")!.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(document.querySelector(".app-confirm")).toBeNull();
  expect(finalePosts[1]).toEqual({ action: "launch", market_ids: ["pl-PL"], budgets: { "pl-PL": { image: 7000 } } });
  expect(box.textContent).toContain("Uruchomiono: Polska.");
});

// „Uruchom, gdy ruszy przecena”: pole tylko przy krajach z przeceną w drodze,
// domyślnie wyłączone; zaznaczone wysyła after_promo, a komunikat mówi, kiedy kraj ruszy sam.
it("okno „Uruchom kampanię”: opcja „Uruchom, gdy w sklepie ruszy przecena” z datą kraju, domyślnie wyłączona", async () => {
  const promo = { ...finaleView, campaign: { ...finaleView.campaign, paused: [{ market_id: "pl-PL", ...paused, promo_at: "2026-11-13T11:24:00Z" }] } };
  current = { ...view, finale: promo };
  await mount(); await open();
  await act(async () => { button("Uruchom kampanię").click(); }); await act(flush);
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  const box = dialog.querySelector<HTMLInputElement>(".launch-promo input")!;
  expect(box.checked).toBe(false);
  expect(dialog.querySelector(".launch-promo")!.textContent).toContain("Uruchom, gdy w sklepie ruszy przecena");
  expect(dialog.querySelector(".launch-promo small")!.textContent).toMatch(/^Polska od 13\.11/);
  await act(async () => { box.click(); });
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(finalePosts.at(-1)).toEqual({ action: "launch", market_ids: ["pl-PL"], budgets: { "pl-PL": { image: 5000 } }, after_promo: true });
  expect(host.querySelector(".product-finale")!.textContent).toMatch(/Ruszy samo, gdy w sklepie wejdzie przecena: Polska \(ok\. 13\.11/);
});

it("wersja sklepu kraju po odmowie: „Wznów” w wierszu kraju — najpierw okno pracy agenta, potem wznowienie w finale (bez ręcznej „Wersji językowej”)", async () => {
  current = { ...view, markets: [...view.markets, { ...view.markets[1], id: "cs-CZ", name: "Czechy", ads: ads({ done: 3 }), campaign: { state: "store", reason: null },
    store: { state: "refused", reason: "Sprzedaż na rynek Czechy jest niemożliwa: brak trasy.", url: "https://ogrzewka.example/cs-cz/", live: false },
    todo: [{ area: "store", text: "Sklep: Sprzedaż na rynek Czechy jest niemożliwa: brak trasy.", action: "resume_store" }] }] };
  await mount(); await open();
  const cs = [...host.querySelectorAll<HTMLElement>(".product-market")][2];
  expect([...cs.querySelectorAll(".product-market-todo li")].map((li) => li.textContent)).toEqual(["Sklep: Sprzedaż na rynek Czechy jest niemożliwa: brak trasy. Wznów"]);
  await act(async () => { cs.querySelector<HTMLButtonElement>(".product-market-todo button")!.click(); }); await act(flush);
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Zrobić wersję językową: Czechy?");
  expect(dialog.textContent).toContain("/cs-cz/");
  expect(finalePosts).toEqual([]);
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(finalePosts).toEqual([{ action: "resume", kind: "store", market_id: "cs-CZ" }]);
});

it("„Dodaj kraje”: błąd zapisu zostawia zaznaczenie do ponowienia", async () => {
  addFails = true;
  await mount(); await open();
  await act(async () => { host.querySelector<HTMLButtonElement>(".product-markets .filter-option")!.click(); }); await act(flush);
  await act(async () => { button("Dodaj 1 kraj").click(); }); await act(flush);
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(host.querySelector(".product-markets-error")?.getAttribute("role")).toBe("alert");
  expect(button("Dodaj 1 kraj").disabled).toBe(false);
  addFails = false;
  await act(async () => { button("Dodaj 1 kraj").click(); }); await act(flush);
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(posts).toEqual([{ action: "add", market_ids: ["cs-CZ"] }, { action: "add", market_ids: ["cs-CZ"] }]);
  expect(button("Dodaj kraje").disabled).toBe(true);
});

it("Finał: publikacja, która teraz się nie udała, mówi, co poszło, co ponowi się samo i co odmówiło", async () => {
  publishResult = { published: [], waiting: ["pl-PL"], refused: ["de-DE"] };
  await mount(); await open();
  await act(async () => { button("Opublikuj").click(); }); await act(flush);
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  const box = host.querySelector<HTMLElement>(".product-finale")!;
  expect(box.querySelector(".product-markets-error")?.textContent).toBe("Nie udało się: Polska (Stripe: konto nie przyjmuje płatności live.) — ponowienie samo za 30 min. Odmowa po 3 próbach: Niemcy (Domena nie odpowiada.) — „Wznów” przy kraju.");
  expect(box.textContent).not.toContain("opublikują się same");
  publishResult = { published: ["pl-PL"], waiting: ["de-DE"], refused: [] };
  await act(async () => { root.unmount(); }); root = createRoot(host);
  await mount(); await open();
  await act(async () => { button("Opublikuj").click(); }); await act(flush);
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); }); await act(flush);
  expect(host.querySelector(".product-finale .product-markets-notice")?.textContent).toBe("Publikujemy: Polska. Nie udało się: Niemcy (Stripe: konto nie przyjmuje płatności live.) — ponowienie samo za 30 min.");
});

it("Finał: brak domeny i ceny — przycisk nieaktywny z krótkimi brakami; po zgodzie „Cofnij zgodę”", async () => {
  current = { ...view, finale: { ...finaleView, publish: { ...finaleView.publish, can: false, missing: ["domain", "price"], missing_text: [], now: [] }, campaign: { ...finaleView.campaign, paused: [], missing: ["page"], markets: [] } } };
  await mount(); await open();
  const box = host.querySelector<HTMLElement>(".product-finale")!;
  expect([...box.querySelectorAll(".review-chip")].map((c) => c.textContent)).toEqual(["domena", "cena", "Strona marki"]);
  expect(button("Opublikuj").disabled).toBe(true);
  expect(button("Uruchom kampanię").disabled).toBe(true);
  await act(async () => { root.unmount(); }); root = createRoot(host);
  current = { ...view, finale: { ...finaleView, publish: { ...finaleView.publish, consent: { at: "2026-11-04T10:00:00Z", by: "ai:authenticated-panel" }, live: ["pl-PL"] } } };
  await mount(); await open();
  expect(host.querySelector(".product-finale-text")!.textContent).toBe("SklepPublikuje się samo · live: Polska");
  expect(button("Opublikuj")).toBeUndefined();
  expect(button("Cofnij zgodę")).toBeTruthy();
});
