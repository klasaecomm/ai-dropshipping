// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CampaignPanel } from "./components/campaign-panel";
import { loadMarkets } from "./lib/market";

// Zakładka Kampania produktu: nagłówek ze stanem i główną akcją, Przygotowanie
// (sklep, Strona na Facebooku, piksel, konto — stan i przycisk), Kraje (sklep, kreacje ♥ z rozwijanym pasem, kampania), Wyniki, Więcej.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.querySelectorAll(".app-confirm").forEach((n) => n.remove()); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0)); };
const P = "5d2a7c10-1111-4aaa-8bbb-000000000001", ACC = "ac000000-0000-4000-8000-000000000001", PAGE = "1000000000000004";
const creative = (n: number, media = "image") => ({ assetId: `a0000000-0000-4000-8000-00000000000${n}`, source: "copy", label: media === "video" ? `Film ${n}` : `Kopia ${n}`, media, headline: `Nagłówek ${n}`, primaryText: "Tekst", url: `/api/assets/${n}` });
const fbPage = (page: Record<string, unknown> | null, extra: Record<string, unknown> = {}) => ({ enabled: true, page: page && { name: "Butosuch", page_id: null, page_url: null, error: null, source: "auto", updated_at: "", ...page },
  last: null, ahead: 0, next_attempt_at: null, paused: null, daily: { used: 0, max: 3 }, session: { state: "ok", checked_at: "2026-10-29T08:00:00Z", account: "Jan Kowalski" }, ...extra });
const ready = fbPage({ status: "ready", page_id: PAGE, page_url: "https://www.facebook.com/profile.php?id=61500000000099" });
type Store = { id: string; liveUrl: string | null; ready: boolean; ownDomain: boolean; pixel: { id: string | null; matches: boolean; linkedNow: boolean } } | null;
const shop = (liveUrl: string | null, extra: Record<string, unknown> = {}): Store => ({ id: `s-${liveUrl}`, liveUrl, ready: !!liveUrl, ownDomain: !!liveUrl, pixel: { id: liveUrl ? "1000000000000002" : null, matches: !!liveUrl, linkedNow: false }, ...extra });
/** Kraj produktu jak z serwera (launchOptions.markets): blokady ze sklepu, kreacji i drugiego języka kraju. */
const market = (id: string, name: string, store: Store, creatives: unknown[], extra: Record<string, unknown> = {}) => {
  const [lang, country] = id.split("-"), conflict = (extra.conflict as string | undefined) ?? null;
  const blockers = [!store?.ready ? `Najpierw opublikuj sklep produktu na rynek ${name}.` : !store.ownDomain ? "Sklep nie działa na własnej domenie." : null, creatives.length ? null : `Brak gotowych kreacji na rynek ${name}.`, conflict].filter(Boolean);
  return { id, name, tag: country, country, language: lang, countries: [country], currency: country === "PL" ? "PLN" : "EUR", store, creatives, conflict, blockers, ready: !blockers.length, ...extra };
};
const options = (extra: Record<string, unknown> = {}) => {
  const o: Record<string, any> = { product: { id: P, name: "Suszarka", brand: "Butosuch" },
    store: { id: "s1", liveUrl: "https://butosuch.example/", ready: true, ownDomain: true, pixel: { id: "1000000000000002", matches: true, linkedNow: false } },
    account: { id: ACC, name: "Example (portfolio firmy)", currency: "PLN", ready: true, blockers: [] }, accountError: null,
    creatives: [creative(1), creative(2), creative(3, "video")], launches: [], website: "https://butosuch.example/", facebookPage: ready,
    adPage: { id: PAGE, name: "Butosuch", url: null } as { id: string; name: string; url: string | null } | null,
    market: { id: "pl-PL", label: "Polska · polski", countries: ["PL"], currency: "PLN" }, group: null, ...extra };
  return { ...o, markets: o.markets ?? [market("pl-PL", "Polska", o.store, o.creatives)] };
};
const promotion = (status: string) => ({ page: { id: PAGE, name: "Butosuch", url: null }, account: { id: ACC, name: "Example (portfolio firmy)" }, businessId: "1000000000000003",
  promotion: { status, code: status === "ABSENT" ? "PAGE_NOT_PROMOTABLE" : null, error: status === "UNVERIFIED" ? "Serwer Meta: HTTP 503" : null, checkedAt: "2026-10-29T09:00:00Z" } });
const launch = (extra: Record<string, unknown> = {}) => ({ id: "l1", productId: P, status: "completed", metaCampaignId: "120299999", error: null, dailyBudget: 10000, creativeCount: 3, createdAt: "2026-10-29T09:30:00Z", activate: false, startedAt: null, ...extra });
type Route = (u: string, init?: RequestInit) => unknown;
/** Odpowiedzi serwera po ścieżce adresu (bez zapytania); POST-y zapisane w `posts`. */
const serve = (routes: Record<string, Route>, posts: { url: string; body: any }[] = []) => vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
  const u = String(url);
  if (init?.method === "POST") posts.push({ url: u, body: JSON.parse(String(init.body)) });
  const key = Object.keys(routes).find((k) => u.split("?")[0] === k);
  if (u === "/api/meta/launch/products" && !key) return Response.json({ products: [{ id: P, name: "Suszarka", brand: "Butosuch", liveUrl: "https://butosuch.example/", ready: true }] });
  if (!key) return Response.json({ ads: {} });
  const v = routes[key](u, init);
  return v instanceof Response ? v : Response.json(v);
});
const render = async () => { await act(async () => { root.render(<CampaignPanel productId={P} onProduct={() => {}} onBack={() => {}} />); await flush(); }); };
/** Wiersz „Przygotowania” po nazwie, wiersz kraju po nazwie i jego komórki (sklep, kreacje, kampania). */
const item = (label: string) => [...host.querySelectorAll<HTMLElement>(".cp-ready li")].find((li) => li.querySelector("strong")!.textContent === label)!;
const country = (name: string) => [...host.querySelectorAll<HTMLElement>(".cp-country")].find((c) => c.querySelector(".cp-country-name strong")!.textContent === name)!;
const cells = (c: HTMLElement) => [...c.querySelectorAll(".cp-country-row > .cp-cell")].map((x) => x.textContent!.replace(/\s+/g, " ").trim());
const pill = () => host.querySelector(".cp-pill")!.textContent;
const button = (text: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent!.replace(/\s+/g, " ").trim() === text);
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); await flush(); }); };
const text = () => host.textContent!.replace(/\s+/g, " ");

it("Przygotowanie: nieopublikowany sklep — Strona i piksel powstaną same, a każdy brak ma link tam, gdzie się go naprawia", async () => {
  serve({ "/api/meta/launch/options": () => options({ store: { id: "s1", liveUrl: null, ready: false, ownDomain: false, pixel: { id: null, matches: false, linkedNow: false } },
    creatives: [], facebookPage: fbPage(null), adPage: null, website: null }) });
  await render();
  expect(pill()).toBe("Czeka na sklep");
  // Jedna kolumna: bez kroków po lewej.
  expect(host.querySelector(".cp-steps, .panes")).toBeNull();
  expect(item("Sklep").dataset.tone).toBe("todo");
  expect(item("Sklep").textContent).toContain("nieopublikowany");
  expect(item("Sklep").querySelector("a")!.getAttribute("href")).toBe(`#/products/${P}/page`);
  // Strona na Facebooku: zakłada się i podpina sama po publikacji sklepu — bez przycisku, który by nic nie zrobił.
  expect(item("Strona na Facebooku").dataset.tone).toBe("wait");
  expect(item("Strona na Facebooku").textContent).toContain("założy się i podepnie sama po publikacji sklepu");
  expect(button("Załóż Stronę")).toBeUndefined();
  expect(item("Piksel Meta").textContent).toContain("podepnie się sam po publikacji sklepu");
  expect(item("Konto reklamowe").dataset.tone).toBe("ok");
  expect(item("Konto reklamowe").textContent).toContain("Example (portfolio firmy) · PLN");
  const pl = country("Polska");
  expect(cells(pl)).toEqual(["nieopublikowany", "brak — zakładka Reklamy", "czeka na sklep"]);
  expect(pl.querySelector("a")!.getAttribute("href")).toBe(`#/products/${P}/creatives`);
});

it("Przygotowanie gotowe zwija się do jednej linii; piksel podpięty przy sprawdzeniu; sklep bez własnej domeny nie wystarcza", async () => {
  let store: Record<string, unknown> = { id: "s1", liveUrl: "https://butosuch.example/", ready: true, ownDomain: true, pixel: { id: "1000000000000002", matches: true, linkedNow: true } };
  serve({ "/api/meta/launch/options": () => options({ store }), "/api/meta/page-promotion": () => promotion("ELIGIBLE") });
  await render();
  const fold = host.querySelector<HTMLDetailsElement>(".cp-ready-fold")!;
  expect(fold.querySelector("summary")!.textContent).toBe("Sklep, Strona na Facebooku, piksel i konto gotowe");
  expect(fold.open).toBe(false);
  expect(item("Piksel Meta").textContent).toContain("podpięty na butosuch.example · teraz");
  expect(item("Strona na Facebooku").textContent).toContain("Butosuch · reklamy wszystkich krajów idą z tej Strony");
  expect(cells(country("Polska"))).toEqual(["butosuch.example", "0 z 3 Pokaż kreacje", "gotowy do kampanii"]);
  expect(pill()).toBe("Gotowa do utworzenia");
  store = { ...store, liveUrl: "https://shops.example/s/d1000003-0000-4000-8000-000000000003/live/", ownDomain: false, pixel: { id: "1000000000000002", matches: true, linkedNow: false } };
  await act(async () => { root.render(<CampaignPanel key="again" productId={P} onProduct={() => {}} onBack={() => {}} />); await flush(); });
  expect(host.querySelector(".cp-ready-fold")).toBeNull();
  expect(item("Piksel Meta").dataset.tone).toBe("bad");
  expect(item("Piksel Meta").textContent).toContain("sklep bez własnej domeny — piksel działa tylko na domenie sklepu");
  expect(cells(country("Polska"))[0]).toBe("bez własnej domeny");
});

// Dostęp do Strony przygotowuje system (POST page-access) — bez instrukcji ręcznego przypisania do portfolio.
it("Strona na Facebooku bez dostępu do reklam: system ją udostępnia, „Ponów” zleca to od razu, potem wszystko gotowe", async () => {
  let status = "ABSENT";
  const posts: { url: string; body: any }[] = [];
  const transport = serve({ "/api/meta/launch/options": () => options(), "/api/meta/page-promotion": () => promotion(status),
    "/api/meta/page-access": () => { status = "ELIGIBLE"; return promotion(status); } }, posts);
  await render();
  expect(item("Strona na Facebooku").dataset.tone).toBe("wait");
  expect(item("Strona na Facebooku").textContent).toContain("Butosuch · system udostępnia ją do reklam");
  expect(pill()).toBe("Czeka na Stronę na Facebooku");
  expect(text()).not.toContain("przypisz ją do portfolio");
  await click(button("Ponów"));
  expect(posts).toEqual([{ url: "/api/meta/page-access", body: { productId: P } }]);
  expect(transport.mock.calls.some(([u]) => String(u) === `/api/meta/page-promotion?productId=${P}&fresh=1`)).toBe(true);
  expect(item("Strona na Facebooku").dataset.tone).toBe("ok");
  expect(host.querySelector(".cp-ready-fold")).not.toBeNull();
});

it("Strona na Facebooku: kolejka, nieudana próba z „Spróbuj ponownie” i wylogowany Facebook z „Zaloguj”", async () => {
  const posts: { url: string; body: any }[] = [];
  let fb: unknown = fbPage({ status: "queued" }, { ahead: 2 });
  serve({ "/api/meta/launch/options": () => options({ facebookPage: fb, adPage: null }), "/api/meta/facebook-page": () => fb, "/api/meta/facebook-session": () => ({ session_check: "c1" }) }, posts);
  await render();
  expect(item("Strona na Facebooku").dataset.tone).toBe("wait");
  expect(item("Strona na Facebooku").textContent).toContain("w kolejce (2 przed nią) · start w ciągu minuty");
  fb = fbPage({ status: "manual", error: "brak logo" });
  await act(async () => { root.render(<CampaignPanel key="b" productId={P} onProduct={() => {}} onBack={() => {}} />); await flush(); });
  expect(item("Strona na Facebooku").dataset.tone).toBe("bad");
  expect(item("Strona na Facebooku").textContent).toContain("nie założona: brak logo");
  await click(button("Spróbuj ponownie"));
  expect(posts.at(-1)).toEqual({ url: "/api/meta/facebook-page", body: { productId: P } });
  fb = fbPage({ status: "queued" }, { paused: "Facebook nie jest zalogowany w Chrome maszyny worker-1 — zaloguj konto w środowisku wykonawczym", session: { state: "login_required", checked_at: "2026-10-29T08:00:00Z", account: null } });
  await act(async () => { root.render(<CampaignPanel key="c" productId={P} onProduct={() => {}} onBack={() => {}} />); await flush(); });
  expect(item("Strona na Facebooku").textContent).toContain("czeka na logowanie Facebooka");
  // Logowanie przez link: jeden link „Zaloguj” zamiast instrukcji o Flocie.
  const link = [...item("Strona na Facebooku").querySelectorAll("a")].find((a) => a.textContent === "Zaloguj")!;
  expect(link.getAttribute("href")).toBe("#/login/facebook");
});

it("Strona założona przed sklepem dostaje jego adres jedną poprawką agenta; „Popraw” wysyła uwagi agentowi", async () => {
  const posts: { url: string; body: any }[] = [];
  serve({ "/api/meta/launch/options": () => options({ website: null }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"), "/api/meta/facebook-page": () => ready }, posts);
  await render();
  expect(item("Strona na Facebooku").textContent).toContain("Strona nie ma adresu sklepu");
  await click(button("Dopisz butosuch.example"));
  expect(posts).toEqual([{ url: "/api/meta/facebook-page", body: { productId: P, notes: "Ustaw witrynę Strony na https://butosuch.example/ (sekcja „Informacje” → „Witryna”). Poza tym nic na Stronie nie zmieniaj." } }]);
  await click(button("Popraw"));
  const area = host.querySelector<HTMLTextAreaElement>("textarea[aria-label='Co poprawić na Stronie']")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, "Inne zdjęcie w tle"); area.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button("Wyślij agentowi"));
  expect(posts.at(-1)).toEqual({ url: "/api/meta/facebook-page", body: { productId: P, notes: "Inne zdjęcie w tle" } });
});

// Kampanie domyślnie wstrzymane, z jasnym opisem, co odznaczyć przy starcie; wideo i zdjęcia osobno.
it("bez finału (formularz): osobne zestawy wideo i zdjęć, domyślnie wstrzymana po drugim potwierdzeniu, potem Wyniki", async () => {
  const posts: { url: string; body: any }[] = [];
  let launches: unknown[] = [];
  const group = (l: Record<string, unknown>) => ({ id: "g1", productId: P, activate: false, createdAt: "2026-10-29T09:30:00Z", markets: [{ marketId: "pl-PL", launch: launch({ groupId: "g1", marketId: "pl-PL", ...l }), error: null }] });
  serve({ "/api/meta/launch/options": () => options({ launches }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/launch-group": (_u, init) => { if (init?.method !== "POST") return { group: group({}) };
      launches = [launch({ status: "accepted", metaCampaignId: null, groupId: "g1" })]; return Response.json({ group: group({ status: "accepted", metaCampaignId: null }) }, { status: 202 }); },
    "/api/meta/product-campaigns": () => ({ account: { id: ACC, name: "Example", metaAccountId: "act_1000000000000001", currency: "PLN" }, campaigns: [], results: null, resultsError: null, app: null, missing: ["120299999"] }) }, posts);
  await render();
  expect(host.querySelector("[aria-label='Nowa kampania']")).not.toBeNull();
  // Jeden kraj: bez wyboru krajów, kreacje kraju widać od razu (bez ulubionych — wszystkie gotowe zaznaczone).
  expect(host.querySelector(".cp-create-bar")).toBeNull();
  const start = () => host.querySelector<HTMLButtonElement>(".launch-start button")!;
  expect(start().disabled).toBe(false);
  await click(host.querySelector("[aria-label='Odznacz: Kopia 2']"));
  const inputs = [...host.querySelectorAll<HTMLInputElement>("input[inputmode=decimal]")];
  expect(inputs.map((i) => i.closest("label")!.textContent)).toEqual([expect.stringContaining("Zestaw wideo"), expect.stringContaining("Zestaw zdjęcia")]);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(inputs[0], "40"); inputs[0].dispatchEvent(new Event("input", { bubbles: true })); });
  const now = host.querySelector<HTMLInputElement>(".launch-start input[type=checkbox]")!;
  expect(now.checked).toBe(false);
  expect(now.closest("label")!.textContent).toContain("Uruchom od razu po utworzeniu");
  expect(text()).toContain("Odznaczone: kampania powstanie wstrzymana i nic nie wyda, dopóki jej nie uruchomisz w tej zakładce.");
  expect(text()).toContain("Zestaw wideo i zestaw zdjęć, razem 90 zł dziennie — dopiero po „Wznów”.");
  await click(start());
  expect(posts).toHaveLength(0);
  expect(start().textContent).toContain("Potwierdź · utwórz wstrzymaną");
  await click(start());
  expect(posts).toHaveLength(1);
  expect(posts[0].url).toBe("/api/meta/launch-group");
  expect(posts[0].body).toEqual({ productId: P, activate: false, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    markets: [{ marketId: "pl-PL", assetIds: [creative(1).assetId, creative(3, "video").assetId], budgets: { video: 4000, image: 5000 } }] });
  expect(pill()).toBe("Meta tworzy kampanię");
  launches = [launch({ groupId: "g1" })];
  await act(async () => { await new Promise((r) => setTimeout(r, 4200)); await flush(); });
  expect(text()).toContain("Kampania utworzona — wstrzymana");
  expect(text()).toContain("Start: uruchom ją w tej zakładce");
  await click(button("Gotowe"));
  expect(host.querySelector("[aria-label='Nowa kampania']")).toBeNull();
  expect(host.querySelector("[aria-label='Wyniki']")).not.toBeNull();
  expect(pill()).toBe("Wstrzymana — ▶ Wznów w Wynikach");
}, 10000);

it("bez finału: „Uruchom od razu” zaznaczone świadomie — start z wydatkiem od razu", async () => {
  const posts: { url: string; body: any }[] = [];
  serve({ "/api/meta/launch/options": () => options({ creatives: [creative(2)] }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/launch-group": () => Response.json({ group: { id: "g2", productId: P, activate: true, createdAt: "", markets: [{ marketId: "pl-PL", launch: launch({ activate: true, startedAt: "2026-10-29T09:31:00Z" }), error: null }] } }, { status: 202 }) }, posts);
  await render();
  const start = () => host.querySelector<HTMLButtonElement>(".launch-start button")!;
  await click(host.querySelector(".launch-start input[type=checkbox]"));
  expect(start().textContent).toContain("Uruchom kampanię · 1");
  expect(text()).toContain("Meta zacznie wydawać budżet od razu po sprawdzeniu reklam.");
  await click(start());
  expect(start().textContent!.replace(/\s/g, " ")).toContain("Potwierdź start · 50 zł dziennie");
  await click(start());
  expect(posts).toEqual([expect.objectContaining({ body: expect.objectContaining({ activate: true }) })]);
  expect(text()).toContain("Kampania działa");
});

it("bez finału: ulubione kreacje zaznaczone od razu, start w toku z wcześniejszego wejścia bez drugiego formularza", async () => {
  serve({ "/api/meta/launch/options": () => options({ creatives: [{ ...creative(2), favorite: true }, creative(1)], launches: [launch({ status: "processing", metaCampaignId: null })] }),
    "/api/meta/page-promotion": () => promotion("ELIGIBLE") });
  await render();
  expect(pill()).toBe("Meta tworzy kampanię");
  expect(host.querySelector(".launch-start")).toBeNull();
  expect(host.querySelector(".launch-card")!.getAttribute("aria-pressed")).toBe("true");
});

const app = (extra: Record<string, unknown> = {}) => ({ launchId: "l1", productId: P, marketId: "pl-PL", launch: { status: "completed", activate: false, startedAt: null, error: null, guard: null },
  basis: { price: 13999, currency: "PLN", breakevenRoas: 1.85, loss: false, reason: null }, override: null, adSets: {}, decisions: [], appends: [], ...extra });
const campaign = (status: string) => ({ id: "120299999", name: "Butosuch — sprzedaż — 2026-10-29", status, effectiveStatus: status, objective: "OUTCOME_SALES", ours: true, productId: P, dailyBudget: 9000, budget: null,
  adSets: [{ id: "120300001", name: "Butosuch — PL — wideo", status, effectiveStatus: status, dailyBudget: 4000 }, { id: "120300002", name: "Butosuch — PL — zdjęcia", status, effectiveStatus: status, dailyBudget: 5000 }],
  ads: [{ id: "120400001", name: "Butosuch — reklama 1", status, effectiveStatus: status, dailyBudget: null, adSetId: "120300001", thumbnail: null }],
  results: { spend: 120, impressions: 9000, clicks: 180, ctr: 0.02, cpc: 0.67, purchases: 3, payments: 2, revenue: 279.98, cpa: 60, roas: 2.33, complete: true } });
const monitoring = (status: string, started: boolean) => ({ account: { id: ACC, name: "Example", metaAccountId: "act_1000000000000001", currency: "PLN" }, campaigns: [campaign(status)],
  results: { period: { from: "2026-10-23", to: "2026-10-29" }, currency: "PLN", timezone: "Europe/Warsaw", storeCount: 1, unvalidated: 0, unmatched: null, asOf: "2026-10-29T10:00:00Z" }, resultsError: null,
  app: { autostop: { mode: "on", defaults: { enabled: true, noSaleSpendX: 1, roasCheckSpendX: 3, minRoas: null }, intervalMin: 30, lastRunAt: "2026-10-29T09:30:00Z", lastError: null },
    campaigns: { "120299999": app({ launch: { status: "completed", activate: false, startedAt: started ? "2026-10-29T09:40:00Z" : null, error: null, guard: null } }) } }, missing: [] });

it("Wyniki (bez finału): wstrzymana czeka na „Wznów kampanię” z potwierdzeniem; wyniki, automat, zestawy z budżetami i Menedżer reklam", async () => {
  const posts: { url: string; body: any }[] = [];
  serve({ "/api/meta/launch/options": () => options({ launches: [launch()] }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/product-campaigns": () => monitoring("PAUSED", false), "/api/meta/status": () => ({ ok: true }) }, posts);
  await render();
  expect(pill()).toBe("Wstrzymana — ▶ Wznów w Wynikach");
  expect(cells(country("Polska"))[2]).toBe("utworzona, wstrzymana");
  expect(text()).toContain("czeka na start");
  expect([...host.querySelectorAll(".kpi-value")].map((k) => k.textContent!.replace(/\s/g, " "))).toEqual(["120,00 zł", "2", "279,98 zł", "2,33×"]);
  // Nazwa kampanii raz — w nagłówku kraju ze stanem, budżetem, „Wznów kampanię” i Menedżerem reklam; tabela bez jej wiersza.
  expect(text().split("Butosuch — sprzedaż — 2026-10-29")).toHaveLength(2);
  expect(host.querySelectorAll(".cp-monitor .campaign-row")).toHaveLength(0);
  expect(host.querySelector<HTMLAnchorElement>("a[href*='adsmanager']")!.href).toBe("https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1000000000000001&selected_campaign_ids=120299999");
  expect(text()).toContain("Automat wyłączania");
  expect(host.querySelector("[aria-label='Zmień budżet: Butosuch — PL — wideo']")!.textContent!.replace(/\s/g, " ")).toContain("40 zł");
  expect(host.querySelector("[aria-label='Zmień budżet: Butosuch — PL — zdjęcia']")!.textContent!.replace(/\s/g, " ")).toContain("50 zł");
  expect(host.querySelector("[aria-label='Wznów: Butosuch — reklama 1']")).not.toBeNull();
  await act(async () => { button("Wznów kampanię")!.click(); await flush(); });
  expect(posts).toHaveLength(0);
  const dialog = document.querySelector(".app-confirm")!;
  expect(dialog.textContent!.replace(/\s/g, " ")).toContain("Ruszą razem z nią jej zestawy i reklamy. Meta zacznie wydawać do 90 zł dziennie");
  await act(async () => { dialog.querySelector<HTMLButtonElement>(".app-confirm-yes")!.click(); await flush(); });
  expect(posts).toEqual([{ url: "/api/meta/status", body: { accountId: ACC, level: "campaign", id: "120299999", action: "activate" } }]);
  // Kolejna kampania tego produktu: formularz pod „Więcej”.
  await click(button("Utwórz kolejną kampanię"));
  expect(host.querySelector("[aria-label='Nowa kampania'] .launch-start")).not.toBeNull();
});

it("Wyniki: działająca kampania ma „Wstrzymaj” bez potwierdzenia, a niepełną kampanię z nieudanego startu widać w historii", async () => {
  const posts: { url: string; body: any }[] = [];
  const failed = launch({ id: "l0", status: "failed", metaCampaignId: "52000000000001", activate: true, createdAt: "2026-10-26T18:55:39Z", guard: { status: "PAUSED", before: "ACTIVE", compensation: "FAILED", paused: true, checkedAt: "2026-10-28T12:00:00Z" },
    completion: { state: "refused", reason: "Brakuje reklam: 1/10 — Meta odrzuca (konto act_1000000000000001)" } });
  serve({ "/api/meta/launch/options": () => options({ launches: [launch({ startedAt: "2026-10-29T09:40:00Z" }), failed] }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/product-campaigns": () => monitoring("ACTIVE", true), "/api/meta/status": () => ({ ok: true }) }, posts);
  await render();
  expect(pill()).toBe("Uruchomiona");
  await click(button("Wstrzymaj"));
  expect(posts).toEqual([{ url: "/api/meta/status", body: { accountId: ACC, level: "campaign", id: "120299999", action: "pause" } }]);
  const history = [...host.querySelectorAll(".cp-more .launch-history li")].map((li) => li.textContent);
  expect(history[0]).toContain("Kampania uruchomiona");
  expect(history[1]).toContain("Kampania niepełna");
});

// Reklamy i strony w językach rynków, produkt startuje sam na wielu krajach — osobna kampania na każdy kraj produktu jednym kliknięciem.
const cr = (id: string, media = "image") => ({ ...creative(0, media), assetId: id, label: `${media === "video" ? "Film" : "Kopia"} ${id.slice(-3)}` });
const PL1 = "b0000000-0000-4000-8000-000000000001", DE1 = "b0000000-0000-4000-8000-000000000011", DE2 = "b0000000-0000-4000-8000-000000000012";
const BE1 = "b0000000-0000-4000-8000-000000000021", NL1 = "b0000000-0000-4000-8000-000000000031", FR1 = "b0000000-0000-4000-8000-000000000041";
const world = (extra: { nl?: Record<string, unknown> } = {}) => [
  market("pl-PL", "Polska", shop("https://butosuch-shop.example/"), [cr(PL1)]),
  market("de-DE", "Niemcy", shop("https://butosuch-shop.example/de-de/"), [cr(DE1), cr(DE2, "video")]),
  market("fr-BE", "Belgia (francuski)", shop("https://butosuch-shop.example/fr-be/"), [cr(BE1)], { tag: "BE-FR" }),
  market("nl-BE", "Belgia (niderlandzki)", shop("https://butosuch-shop.example/nl-be/"), [cr(NL1)], { tag: "BE-NL", ...extra.nl }),
  market("fr-FR", "Francja", null, [cr(FR1)], { language: "francuski" }),
];

it("Kraje: tabela krajów z flagą — sklep w języku kraju, kreacje kraju i kampania; drugi język kraju z powodem", async () => {
  serve({ "/api/meta/launch/options": () => options({ markets: world({ nl: { conflict: "Belgia ma już kampanię po francusku — jeden język na kraj." } }) }), "/api/meta/page-promotion": () => promotion("ELIGIBLE") });
  await render();
  const rows = [...host.querySelectorAll<HTMLElement>(".cp-country")];
  expect(rows.map((r) => r.querySelector(".cp-country-name strong")!.textContent)).toEqual(["Polska", "Niemcy", "Belgia (francuski)", "Belgia (niderlandzki)", "Francja"]);
  expect(rows.map((r) => r.querySelector(".market-flag-emoji")!.textContent)).toEqual(["🇵🇱", "🇩🇪", "🇧🇪", "🇧🇪", "🇫🇷"]);
  expect(cells(country("Niemcy"))).toEqual(["butosuch-shop.example/de-de", "0 z 2 Pokaż kreacje", "gotowy do kampanii"]);
  expect(cells(country("Belgia (niderlandzki)"))[2]).toBe("Belgia ma już kampanię po francusku — jeden język na kraj.");
  expect(cells(country("Francja"))).toEqual(["brak wersji kraju", "0 z 1 Pokaż kreacje", "czeka na sklep"]);
  // Wspólne: jedna Strona, piksel i konto dla wszystkich krajów — gotowe zwinięte.
  expect(host.querySelector(".cp-ready-fold")).not.toBeNull();
});

it("bez finału: osobna kampania na każdy gotowy kraj (jeden język na kraj), budżet wspólny i własny kraju, suma w potwierdzeniu, wynik i ponowienie per kraj", async () => {
  const posts: { url: string; body: any }[] = [];
  const result = (marketId: string, l: Record<string, unknown> | null, error: string | null = null) => ({ marketId, launch: l && launch({ id: `l-${marketId}`, marketId, groupId: "g1", ...l }), error });
  let polled = 0;
  serve({ "/api/meta/launch/options": () => options({ markets: world() }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/launch-group": (_u, init) => {
      if (init?.method !== "POST") { polled++; return { group: { id: "g1", productId: P, activate: false, createdAt: "", markets: [result("pl-PL", {}), result("de-DE", {}), result("nl-BE", null, "Najpierw opublikuj sklep produktu na rynek Belgia.")] } }; }
      if (posts.length > 1) return Response.json({ group: { id: "g2", productId: P, activate: false, createdAt: "", markets: [result("nl-BE", { status: "accepted", metaCampaignId: null })] } }, { status: 202 });
      return Response.json({ group: { id: "g1", productId: P, activate: false, createdAt: "", markets: [result("pl-PL", { status: "accepted", metaCampaignId: null }), result("de-DE", { status: "accepted", metaCampaignId: null }),
        result("nl-BE", null, "Najpierw opublikuj sklep produktu na rynek Belgia.")] } }, { status: 202 });
    } }, posts);
  await render();
  // Domyślnie wszystkie gotowe kraje, z Belgii tylko pierwszy język; Francja bez sklepu — wyłączona z powodem.
  const opt = (name: string) => [...host.querySelectorAll<HTMLButtonElement>(".cp-create-bar .filter-option")].find((b) => b.textContent!.includes(name))!;
  expect(host.querySelector(".cp-create-bar summary")!.textContent).toContain("Kraje kampanii · 3");
  expect(["Polska", "Niemcy", "Belgia (francuski)", "Belgia (niderlandzki)", "Francja"].map((n) => [opt(n).getAttribute("aria-checked"), opt(n).disabled])).toEqual([["true", false], ["true", false], ["true", false], ["false", true], ["false", true]]);
  expect(opt("Belgia (niderlandzki)").textContent).toContain("jeden język na kraj — najpierw odznacz: Belgia (francuski)");
  expect(opt("Francja").textContent).toContain("Najpierw opublikuj sklep produktu na rynek Francja.");
  expect(text()).toContain("Bez kampanii: Francja");
  // Zamiana języka w Belgii: odznaczony francuski odblokowuje niderlandzki.
  await click(opt("Belgia (francuski)"));
  expect(opt("Belgia (niderlandzki)").disabled).toBe(false);
  await click(opt("Belgia (niderlandzki)"));
  expect([...host.querySelectorAll(".cp-launch-market strong")].map((n) => n.textContent)).toEqual(["Polska", "Niemcy", "Belgia (niderlandzki)"]);
  // Siatki kreacji krajów zwinięte (szybki widok), kreacje kraju po rozwinięciu.
  expect(host.querySelector(".launch-grid")).toBeNull();
  const de = [...host.querySelectorAll(".cp-launch-market")][1];
  await click([...de.querySelectorAll("button")].find((b) => b.textContent!.startsWith("Kreacje")));
  expect([...host.querySelectorAll(".launch-card")].map((c) => c.getAttribute("aria-label"))).toEqual(["Odznacz: Kopia 011", "Odznacz: Film 012"]);
  // Budżet: ten sam dla każdego kraju, Niemcy dostają własny budżet zestawu zdjęć.
  await click([...de.querySelectorAll("button")].find((b) => b.textContent === "Zmień budżet"));
  const own = [...de.querySelectorAll<HTMLInputElement>("input[inputmode=decimal]")];
  expect(own.map((i) => i.closest("label")!.textContent)).toEqual([expect.stringContaining("Niemcy · zestaw wideo"), expect.stringContaining("Niemcy · zestaw zdjęcia")]);
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(own[1], "70"); own[1].dispatchEvent(new Event("input", { bubbles: true })); });
  expect(de.textContent!.replace(/\s/g, " ")).toContain("wideo 50 zł + zdjęcia 70 zł dziennie");
  expect(text()).toContain("3 kraje, osobna kampania na każdy, razem 220 zł dziennie — dopiero po „Wznów”.");
  const start = () => host.querySelector<HTMLButtonElement>(".launch-start button")!;
  expect(start().textContent).toContain("Utwórz kampanie · 3 kraje");
  await click(start());
  expect(posts).toHaveLength(0);
  expect(start().textContent!.replace(/\s/g, " ")).toContain("Potwierdź · utwórz 3 wstrzymane · razem 220 zł dziennie");
  await click(start());
  expect(posts[0]).toEqual({ url: "/api/meta/launch-group", body: { productId: P, activate: false, requestId: expect.any(String), markets: [
    { marketId: "pl-PL", assetIds: [PL1], budgets: { image: 5000 } }, { marketId: "de-DE", assetIds: [DE1, DE2], budgets: { video: 5000, image: 7000 } }, { marketId: "nl-BE", assetIds: [NL1], budgets: { image: 5000 } }] } });
  // Wynik per kraj: dwa w toku, jeden nie ruszył z powodem.
  expect(text()).toContain("Meta tworzy kampanie (2 kraje z 3)");
  const lines = () => [...host.querySelectorAll(".cp-group-lines li")].map((li) => li.textContent!.replace(/\s+/g, " ").trim());
  expect(lines()).toEqual(["🇵🇱 PolskaMeta tworzy kampanię", "🇩🇪 NiemcyMeta tworzy kampanię", "🇧🇪NL Belgia (niderlandzki)nie ruszyło — Najpierw opublikuj sklep produktu na rynek Belgia."]);
  await act(async () => { await new Promise((r) => setTimeout(r, 4200)); await flush(); });
  expect(polled).toBe(1);
  expect(text()).toContain("Utworzone dla: Polska, Niemcy");
  expect(text()).toContain("Nie ruszyło dla: Belgia (niderlandzki). Pozostałe kraje działają niezależnie.");
  // Ponowienie tylko kraju bez kampanii — nowy start, bez drugiej kampanii dla Polski i Niemiec.
  await click(button("Spróbuj ponownie: Belgia (niderlandzki)"));
  expect(posts[1].body).toEqual({ productId: P, activate: false, requestId: expect.any(String), markets: [{ marketId: "nl-BE", assetIds: [NL1], budgets: { image: 5000 } }] });
  expect(posts[1].body.requestId).not.toBe(posts[0].body.requestId);
}, 10000);

it("monitoring po krajach: każdy kraj z flagą, swoją kampanią, akcją i tabelą; wyniki razem na górze", async () => {
  const posts: { url: string; body: any }[] = [];
  const de = { ...campaign("PAUSED"), id: "120299998", name: "Butosuch — DE — sprzedaż — 2026-10-30", adSets: [{ id: "120300011", name: "Butosuch — DE — zdjęcia", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: 7000 }], ads: [],
    dailyBudget: 7000, results: { ...campaign("PAUSED").results, spend: 30, revenue: 0, payments: 0, purchases: 0 } };
  const data = monitoring("ACTIVE", true);
  data.campaigns = [campaign("ACTIVE"), de] as any;
  (data as any).markets = { "120299999": "pl-PL", "120299998": "de-DE" };
  (data.app.campaigns as any)["120299998"] = app({ marketId: "de-DE", launchId: "l2" });
  serve({ "/api/meta/launch/options": () => options({ markets: world().slice(0, 2), launches: [launch({ startedAt: "2026-10-29T09:40:00Z", groupId: "g1", marketId: "pl-PL" }), launch({ id: "l2", metaCampaignId: "120299998", groupId: "g1", marketId: "de-DE" })] }),
    "/api/meta/page-promotion": () => promotion("ELIGIBLE"), "/api/meta/product-campaigns": () => data, "/api/meta/status": () => ({ ok: true }) }, posts);
  await render();
  expect(pill()).toBe("Uruchomiona");
  expect(cells(country("Niemcy"))[2]).toBe("utworzona, wstrzymana");
  const sections = [...host.querySelectorAll(".cp-monitor-market")];
  expect(sections.map((s) => s.getAttribute("aria-label"))).toEqual(["Kampanie: Polska", "Kampanie: Niemcy"]);
  expect(sections.map((s) => s.querySelector(".cp-monitor-title .market-flag-emoji")!.textContent)).toEqual(["🇵🇱", "🇩🇪"]);
  expect(sections.map((s) => s.querySelector(".cp-monitor-title strong")!.textContent)).toEqual(["Butosuch — sprzedaż — 2026-10-29", "Butosuch — DE — sprzedaż — 2026-10-30"]);
  expect(sections[1].textContent).toContain("czeka na start");
  expect(sections.map((s) => s.querySelectorAll(".campaign-row").length)).toEqual([0, 0]);
  // Wyniki wszystkich krajów razem; każdy kraj ma własną tabelę zestawów.
  expect([...host.querySelectorAll(".kpi-value")].map((k) => k.textContent!.replace(/\s/g, " "))).toEqual(["150,00 zł", "2", "279,98 zł", "1,87×"]);
  expect(sections[1].querySelector("[aria-label='Zmień budżet: Butosuch — DE — zdjęcia']")).not.toBeNull();
  expect(sections[0].querySelector("[aria-label='Zmień budżet: Butosuch — DE — zdjęcia']")).toBeNull();
  // Wznowienie jednego kraju nie rusza drugiego.
  await act(async () => { [...sections[1].querySelectorAll("button")].find((b) => b.textContent!.includes("Wznów kampanię"))!.click(); await flush(); });
  await act(async () => { document.querySelector<HTMLButtonElement>(".app-confirm .app-confirm-yes")!.click(); await flush(); });
  expect(posts).toEqual([{ url: "/api/meta/status", body: { accountId: ACC, level: "campaign", id: "120299998", action: "activate" } }]);
});

// Kampanie krajów tworzone przez serwer od razu jako wstrzymane na wszystkie kraje, operator klika tylko „Uruchom”; wybór kreacji tylko serduszkiem i zawsze z potwierdzeniem, kafelek niczego nie odznacza.
const U = (n: number) => `c0000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const photo = (n: number, favorite = false) => ({ ...creative(0), assetId: U(n), label: `Własna ${n}`, url: `/api/assets/${U(n)}`, favorite });
const profile = (id: string, kraj: string) => ({ id, version: 1, country: id.slice(3), content_locale: id, language: id.slice(0, 2), currency: "EUR", path: id.toLowerCase(), pl: { kraj, w_kraju: "", jezyk: "", po: "" } });
const marketsRoute = () => ({ profiles: [profile("pl-PL", "Polska"), profile("de-DE", "Niemcy")], setting: { market_id: "pl-PL", market_ids: ["pl-PL"], revision: 1, label: "Polska", profile: profile("pl-PL", "Polska") } });
const publishOf = (extra: Record<string, unknown> = {}) => ({ consent: null, missing: [], missing_text: [], can: false, now: [], live: ["pl-PL", "de-DE"], later: [], problems: [], ...extra });

it("kampanie powstają same: stan kraju, kreacje tylko serduszkiem z potwierdzeniem, „Uruchom kampanię” w nagłówku; ręczna kampania pod „Więcej”", async () => {
  const posts: { url: string; body: any }[] = [];
  const de = [photo(4), photo(5)];
  const markets = [market("pl-PL", "Polska", shop("https://butosuch.example/"), [photo(1, true)]), market("de-DE", "Niemcy", shop("https://butosuch.example/de-de/"), de)];
  const pl = { id: "l1", campaign_id: "120299999", budgets: { image: 5000 }, daily_budget: 5000, created_at: "2026-11-04T09:00:00Z" };
  const finale = { product_id: P, publish: publishOf(),
    campaign: { auto: true, currency: "PLN", missing: ["creatives"], paused: [{ market_id: "pl-PL", ...pl }],
      markets: [{ market_id: "pl-PL", state: "paused", reason: null, at: null, favorites: 1, creatives: 1, launch: pl, campaign_assets: [U(1)], additions: [] }, { market_id: "de-DE", state: "creatives", reason: null, at: null, favorites: 0, creatives: 2, launch: null }] } };
  serve({ "/api/markets": marketsRoute, "/api/meta/launch/options": () => options({ markets, launches: [launch({ marketId: "pl-PL" })] }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    [`/api/products/${P}/finale`]: (_u, init) => init?.method === "POST" ? { ...finale, result: [{ market_id: "pl-PL", started: true, error: null }] } : finale }, posts);
  await loadMarkets();
  await render();
  expect(pill()).toBe("Gotowa do uruchomienia · Polska");
  expect(cells(country("Polska"))).toEqual(["butosuch.example", "1 z 1 Pokaż kreacje", "wstrzymana · 50 zł dziennie"]);
  expect(cells(country("Niemcy"))).toEqual(["butosuch.example/de-de", "0 z 2 Pokaż kreacje", "wybierz kreacje (♥)"]);
  // Wyniki dopiero po uruchomieniu — przed startem nic w nich nie ma.
  expect(host.querySelector("[aria-label='Wyniki']")).toBeNull();
  // Pas kreacji Niemiec: rozwija się pod wierszem, miniatury serwera, bez ulubionych — od razu „Wszystkie”.
  const toggle = country("Niemcy").querySelector<HTMLButtonElement>(".cp-fav-toggle")!;
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  const drawer = country("Niemcy").querySelector(".cp-drawer")!;
  expect([...drawer.querySelectorAll("img")].map((i) => i.getAttribute("src"))).toEqual([`/api/assets/${U(4)}?w=320`, `/api/assets/${U(5)}?w=320`]);
  // Kliknięcie w kafelek niczego nie zmienia, tylko powiększa kreację w oknie (pełny plik, nie miniatura); × zamyka.
  await click(drawer.querySelector(".cp-tile-media"));
  expect(posts).toHaveLength(0);
  const zoom = document.querySelector<HTMLElement>(".app-dialog .cp-preview")!;
  expect(zoom.querySelector(".cp-preview-full")!.getAttribute("src")).toBe(`/api/assets/${U(4)}`);
  expect(zoom.querySelector(".cp-preview-low")!.getAttribute("src")).toBe(`/api/assets/${U(4)}?w=640`);
  await click(zoom.querySelector(".app-dialog-close"));
  expect(document.querySelector(".app-dialog")).toBeNull();
  // Serduszko pyta, „Anuluj” nic nie zapisuje.
  await click(drawer.querySelector(`[aria-label='Dodaj do kampanii: Własna 4']`));
  let dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Dodać do kampanii?");
  expect(dialog.textContent).toContain("„Własna 4” pójdzie do kampanii — także ta sama reklama w pozostałych krajach.");
  await click([...dialog.querySelectorAll("button")].find((b) => b.textContent === "Anuluj"));
  expect(posts).toHaveLength(0);
  await click(drawer.querySelector(`[aria-label='Dodaj do kampanii: Własna 4']`));
  await click(document.querySelector(".app-confirm .app-confirm-yes"));
  expect(posts.at(-1)).toEqual({ url: `/api/products/${P}/finale`, body: { action: "favorite", asset_id: U(4), value: true } });
  // Kampania Polski już powstała: kreacja w niej ma serduszko bez przycisku; serduszko spoza niej dokłada (osobny test).
  await click(country("Polska").querySelector(".cp-fav-toggle"));
  expect(country("Polska").querySelector(".cp-heart[data-static]")).not.toBeNull();
  expect(country("Polska").querySelector("button.cp-heart")).toBeNull();
  expect(country("Polska").textContent).toContain("Serduszko dokłada kreację do kampanii — ruszy z nią po „Uruchom kampanię”.");
  // „Uruchom kampanię” w nagłówku, z potwierdzeniem.
  await click(host.querySelector(".cp-top-actions button:last-child"));
  dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Uruchomić kampanię: Polska?");
  await click(dialog.querySelector(".app-confirm-yes"));
  expect(posts.at(-1)!.body).toEqual({ action: "launch", market_ids: ["pl-PL"], budgets: { "pl-PL": { image: 5000 } } });
  expect(text()).toContain("Uruchomiono: Polska.");
  // Ręczna kampania zostaje: dotychczasowy formularz pod „Więcej”.
  await click(button("Utwórz kampanię ręcznie"));
  expect(host.querySelector(".cp-more .launch-start input[type=checkbox]")!.closest("label")!.textContent).toContain("Uruchom od razu po utworzeniu");
});

it("usunięcie z kampanii pyta o potwierdzenie; kampania bierze pierwsze 10 ulubionych, kolejne są oznaczone", async () => {
  const posts: { url: string; body: any }[] = [];
  const list = Array.from({ length: 12 }, (_, i) => photo(i + 1, true)).concat(photo(13));
  const finale = { product_id: P, publish: publishOf({ live: ["pl-PL"] }), campaign: { auto: true, currency: "PLN", missing: [], paused: [],
    markets: [{ market_id: "pl-PL", state: "settling", reason: null, at: "2026-11-05T21:40:00Z", favorites: 12, creatives: 13, launch: null }] } };
  serve({ "/api/meta/launch/options": () => options({ creatives: list }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"), [`/api/products/${P}/finale`]: () => finale }, posts);
  await render();
  expect(cells(country("Polska"))[1]).toBe("12 z 13 Pokaż kreacje");
  await click(country("Polska").querySelector(".cp-fav-toggle"));
  const drawer = country("Polska").querySelector(".cp-drawer")!;
  expect(drawer.textContent).toContain("Kampania bierze pierwsze 10 z 12.");
  expect(drawer.querySelectorAll(".cp-tile")).toHaveLength(12);
  expect([...drawer.querySelectorAll(".cp-tile[data-over] .cp-tile-text small")].map((n) => n.textContent)).toEqual(["Własna 11", "Własna 12"]);
  await click(button("Wszystkie · 13"));
  expect(drawer.querySelectorAll(".cp-tile")).toHaveLength(13);
  await click(drawer.querySelector(`[aria-label='Usuń z kampanii: Własna 1']`));
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Usunąć z kampanii?");
  expect(dialog.querySelector(".app-confirm-yes")!.textContent).toBe("Usuń z kampanii");
  await click(dialog.querySelector(".app-confirm-yes"));
  expect(posts).toEqual([{ url: `/api/products/${P}/finale`, body: { action: "favorite", asset_id: U(1), value: false } }]);
});

it("„Opublikuj” w Przygotowaniu: gotowe wersje krajów, potwierdzenie i wynik; kraje pokazują, co gotowe", async () => {
  const posts: { url: string; body: any }[] = [];
  const unpublished = { id: "s-pl", liveUrl: null, ready: false, ownDomain: false, pixel: { id: null, matches: false, linkedNow: false } };
  const markets = [market("pl-PL", "Polska", { ...unpublished, id: "s-pl" }, [photo(1, true)]), market("de-DE", "Niemcy", { ...unpublished, id: "s-de" }, [photo(2, true)])];
  const finale = (consent: unknown) => ({ product_id: P, publish: publishOf({ can: true, consent, live: [], now: [{ build_id: "b-de", market_id: "de-DE" }], later: ["pl-PL"], waiting: "Czeka na koniec poprawki sklepu głównego." }),
    campaign: { auto: true, currency: "PLN", missing: ["page", "store"], paused: [], markets: [{ market_id: "pl-PL", state: "store", reason: "Najpierw opublikuj sklep.", at: null, favorites: 1, creatives: 1, launch: null },
      { market_id: "de-DE", state: "store", reason: "Najpierw opublikuj sklep.", at: null, favorites: 1, creatives: 1, launch: null }] } });
  let consent: unknown = null;
  serve({ "/api/markets": marketsRoute, "/api/meta/launch/options": () => options({ store: { ...unpublished, id: "s-pl" }, markets, facebookPage: fbPage(null), adPage: null, website: null }),
    [`/api/products/${P}/finale`]: (_u, init) => { if (init?.method === "POST") { consent = { at: "2026-11-05T21:00:00Z", by: "ai:authenticated-panel" }; return { ...finale(consent), result: { published: ["de-DE"] } }; } return finale(consent); } }, posts);
  await loadMarkets();
  await render();
  expect(pill()).toBe("Czeka na sklep");
  expect(item("Sklep").textContent).toContain("gotowe do publikacji: Niemcy · Polska po odbiorze");
  expect(cells(country("Polska"))[0]).toBe("w przygotowaniu");
  expect(cells(country("Niemcy"))[0]).toBe("gotowy do publikacji");
  expect(cells(country("Niemcy"))[2]).toBe("czeka na sklep");
  await click(button("Opublikuj"));
  const dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Opublikować sklep?");
  await click(dialog.querySelector(".app-confirm-yes"));
  expect(posts).toEqual([{ url: `/api/products/${P}/finale`, body: { action: "publish" } }]);
  expect(text()).toContain("Publikujemy: Niemcy.");
  expect(item("Sklep").dataset.tone).toBe("wait");
  expect(item("Sklep").textContent).toContain("Czeka na koniec poprawki sklepu głównego.");
  expect(cells(country("Niemcy"))[0]).toBe("publikuje się");
});

// Przerwa Meta (za dużo zapytań z konta po starcie kampanii) nie może barwić Strony i konta na czerwono ani powtarzać komunikatu.
it("przerwa Meta: Strona czeka bez czerwieni i bez „Sprawdź ponownie”, konto mówi raz, co się dzieje i do kiedy, nagłówek też", async () => {
  const until = new Date(Date.now() + 20 * 60_000).toISOString(), hhmm = new Date(until).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
  serve({ "/api/meta/launch/options": () => options({ account: { id: ACC, name: "Example (portfolio firmy)", currency: "PLN", ready: true, blockers: [], pauseUntil: until } }),
    "/api/meta/page-promotion": () => ({ ...promotion("UNVERIFIED"), promotion: { status: "UNVERIFIED", code: "META_RATE_LIMITED", error: "Meta chwilowo ogranicza zapytania.", checkedAt: new Date().toISOString(), retryAt: until } }) });
  await render();
  const page = item("Strona na Facebooku"), account = item("Konto reklamowe");
  expect(page.dataset.tone).toBe("wait");
  expect(page.textContent).toContain(`Butosuch · sprawdzę dostęp do reklam po przerwie w Mecie (ok. ${hhmm})`);
  expect(page.textContent).not.toContain("nie potwierdziła");
  expect(button("Sprawdź ponownie")).toBeUndefined();
  expect(account.dataset.tone).toBe("wait");
  expect(account.textContent).toContain(`Example (portfolio firmy) · Meta chwilowo ogranicza zapytania (za dużo naraz), wraca ok. ${hhmm} — nic nie trzeba robić`);
  expect(account.textContent).not.toContain("strony");
  expect(pill()).toBe(`Przerwa w Mecie do ok. ${hhmm}`);
});

it("Strona niesprawdzona z innego powodu: mówi wprost, czego nie udało się sprawdzić, i daje „Sprawdź ponownie”", async () => {
  serve({ "/api/meta/launch/options": () => options(), "/api/meta/page-promotion": () => promotion("UNVERIFIED") });
  await render();
  expect(item("Strona na Facebooku").dataset.tone).toBe("bad");
  expect(item("Strona na Facebooku").textContent).toContain("Butosuch · nie udało się sprawdzić, czy konto może z niej reklamować");
  expect(button("Sprawdź ponownie")).toBeDefined();
});

// Start kilku krajów może trafić na limit Meta w połowie; panel nie może wtedy pokazywać „wstrzymana”.
// Start to zlecenie: kraj „uruchamia się” z godziną dokończenia, a odpowiedź mówi, co ruszyło i co dokończy się samo.
it("„Uruchom kampanię” jako zlecenie: kraj uruchamia się z godziną dokończenia, nieudany start wraca z powodem, odpowiedź bez czerwieni dla kolejki", async () => {
  const posts: { url: string; body: any }[] = [];
  const at = new Date(Date.now() + 6 * 60_000).toISOString(), hhmm = new Date(at).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
  const l = (id: string) => ({ id, campaign_id: `1202${id}`, budgets: { image: 5000 }, daily_budget: 5000, created_at: "2026-11-06T09:00:00Z" });
  const markets = [market("pl-PL", "Polska", shop("https://butosuch.example/"), [photo(1, true)]), market("de-DE", "Niemcy", shop("https://butosuch.example/de-de/"), [photo(2, true)]),
    market("cs-CZ", "Czechy", shop("https://butosuch.example/cs-cz/"), [photo(3, true)])];
  const finale = { product_id: P, publish: publishOf(),
    campaign: { auto: true, currency: "PLN", missing: [], paused: [{ market_id: "cs-CZ", ...l("3") }],
      markets: [{ market_id: "pl-PL", state: "started", reason: null, at: null, favorites: 1, creatives: 1, launch: l("1") },
        { market_id: "de-DE", state: "starting", reason: null, at, favorites: 1, creatives: 1, launch: l("2") },
        { market_id: "cs-CZ", state: "paused", reason: "Serwer Meta: Reklama odrzucona", at: null, favorites: 1, creatives: 1, launch: l("3") }] } };
  const withCzech = () => { const m = marketsRoute(); return { ...m, profiles: [...m.profiles, profile("cs-CZ", "Czechy")] }; };
  serve({ "/api/markets": withCzech, "/api/meta/launch/options": () => options({ markets, launches: [launch({ marketId: "pl-PL", startedAt: "2026-11-07T11:00:00Z" })] }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/product-campaigns": () => ({ account: null, campaigns: [], results: null, resultsError: null, app: null, missing: [], markets: {} }),
    [`/api/products/${P}/finale`]: (_u, init) => init?.method === "POST" ? { ...finale, result: [{ market_id: "cs-CZ", started: false, queued: true, at, error: null }] } : finale }, posts);
  await loadMarkets();
  await render();
  expect(pill()).toBe(`Działa: Polska · Uruchamia się: Niemcy · dokończy ok. ${hhmm}`);
  expect(cells(country("Niemcy"))[2]).toBe(`uruchamia się · dokończy ok. ${hhmm}`);
  expect(cells(country("Czechy"))[2]).toBe("nie wystartowała — Serwer Meta: Reklama odrzucona");
  expect(cells(country("Polska"))[2]).toBe("działa");
  // Ponowny start Czech: kolejka to nie błąd — notka, kiedy dokończy.
  await click(host.querySelector(".cp-top-actions button:last-child"));
  await click(document.querySelector(".app-confirm .app-confirm-yes"));
  expect(posts.at(-1)!.body).toEqual({ action: "launch", market_ids: ["cs-CZ"], budgets: { "cs-CZ": { image: 5000 } } });
  expect(host.querySelector(".product-markets-error")).toBeNull();
  expect(host.querySelector(".product-markets-notice")!.textContent).toBe(`Uruchamia się samo: Czechy (ok. ${hhmm}) — Meta przepuszcza ograniczoną liczbę zmian naraz.`);
});

// Serduszko dokłada zdjęcia i filmy do istniejącej kampanii; kliknięcie w zdjęcie otwiera powiększenie w zamykanym oknie.
it("kampania już działa: serduszko przy kreacji spoza niej dokłada ją (z potwierdzeniem), w trakcie — „dodaje się”; powiększenie ma ten sam wybór", async () => {
  const posts: { url: string; body: any }[] = [];
  const film = { ...creative(0, "video"), assetId: U(3), label: "Film 3", url: `/api/assets/${U(3)}`, favorite: false };
  const list = [photo(1, true), photo(2, true), film];
  const pl = { id: "l1", campaign_id: "120299999", budgets: { image: 5000 }, daily_budget: 5000, created_at: "2026-11-04T09:00:00Z" };
  const view = (additions: unknown[]) => ({ product_id: P, publish: publishOf({ live: ["pl-PL"] }), campaign: { auto: true, currency: "PLN", missing: [], paused: [],
    markets: [{ market_id: "pl-PL", state: "started", reason: null, at: null, favorites: 2, creatives: 3, launch: pl, campaign_assets: [U(1)], additions }] } });
  let finale = view([]);
  serve({ "/api/meta/launch/options": () => options({ creatives: list, launches: [launch({ marketId: "pl-PL", startedAt: "2026-11-05T10:00:00Z" })] }), "/api/meta/page-promotion": () => promotion("ELIGIBLE"),
    "/api/meta/product-campaigns": () => ({ account: { id: ACC, name: "Example", metaAccountId: "act_1000000000000001", currency: "PLN" }, campaigns: [], results: null, resultsError: null, app: null, missing: [] }),
    [`/api/products/${P}/finale`]: (_u, init) => { if (init?.method === "POST") finale = view([{ asset_id: U(2), state: "waiting", reason: null }]); return init?.method === "POST" ? { ...finale, result: { queued: [{ market_id: "pl-PL", asset_id: U(2) }] } } : finale; } }, posts);
  await render();
  // W kampanii jest 1 z 3 (start), a nie liczba serduszek.
  expect(cells(country("Polska"))[1]).toBe("1 z 3 Pokaż kreacje");
  await click(country("Polska").querySelector(".cp-fav-toggle"));
  const drawer = country("Polska").querySelector(".cp-drawer")!;
  expect(drawer.textContent).toContain("Serduszko dokłada kreację do działającej kampanii — od razu się wyświetla.");
  await click(button("Wszystkie · 3"));
  // Ulubiona sprzed (np. z Reklam) jest oznaczona „poza kampanią” — sama nie wchodzi.
  expect([...drawer.querySelectorAll(".cp-tile[data-over] .cp-tile-text small")].map((n) => n.textContent)).toEqual(["Własna 2"]);
  // Film bez zestawu wideo w kampanii: potwierdzenie mówi o nowym zestawie z budżetem; „Anuluj” nic nie wysyła.
  await click(drawer.querySelector(`[aria-label='Dodaj do kampanii: Film 3']`));
  let dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.textContent).toContain("„Film 3” dojdzie do kampanii: Polska i od razu zacznie się wyświetlać.");
  expect(dialog.textContent).toMatch(/Kampania nie ma jeszcze zestawu wideo — powstanie nowy z budżetem 50\s*zł dziennie, od razu włączony\./);
  await click([...dialog.querySelectorAll("button")].find((b) => b.textContent === "Anuluj"));
  expect(posts).toHaveLength(0);
  // Zdjęcie dokłada się z powiększenia: ten sam wybór jako przycisk w oknie.
  await click(drawer.querySelector("[aria-label='Powiększ: Własna 2']"));
  const zoom = document.querySelector<HTMLElement>(".app-dialog .cp-preview")!;
  expect(zoom.querySelector(".cp-preview-full")!.getAttribute("src")).toBe(`/api/assets/${U(2)}`);
  await click([...zoom.querySelectorAll("button")].find((b) => b.textContent!.includes("Dodaj do kampanii")));
  dialog = document.querySelector<HTMLElement>(".app-confirm")!;
  expect(dialog.querySelector(".app-confirm-title")!.textContent).toBe("Dodać do kampanii?");
  expect(dialog.textContent).not.toContain("zestawu");
  await click(dialog.querySelector(".app-confirm-yes"));
  expect(posts.at(-1)).toEqual({ url: `/api/products/${P}/finale`, body: { action: "campaign_add", asset_id: U(2) } });
  // Zlecenie w toku: w powiększeniu i na kafelku „dodaje się”, bez drugiego przycisku.
  expect(zoom.textContent).toContain("Dodaje się do kampanii…");
  await click(zoom.querySelector(".app-dialog-close"));
  expect(drawer.querySelector("[aria-label='Dodaje się do kampanii']")).not.toBeNull();
  expect(drawer.querySelector("[aria-label='Dodaj do kampanii: Własna 2']")).toBeNull();
});
