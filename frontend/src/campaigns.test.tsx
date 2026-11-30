// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CampaignsPage } from "./components/campaigns";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { localStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const A = "7c1f3a52-9d0e-4b7a-8f61-2a4c5e6d7b80";
const results = (spend: number, payments: number, revenue: number) => ({ spend, impressions: 10000, clicks: 200, ctr: 0.02, cpc: spend / 200, purchases: payments + 1, payments, revenue, cpa: spend / payments, roas: revenue / spend, complete: true });
const campaign = (id: string, name: string, status: string, extra: Record<string, unknown> = {}) => ({ id, name, status, effectiveStatus: status, objective: "OUTCOME_SALES", ours: true, productId: null,
  dailyBudget: 8000, budget: { level: "adset", id: `${id}9` }, adSets: [{ id: `${id}9`, name: "PL", status, effectiveStatus: status, dailyBudget: 8000 }], ads: [], results: null, ...extra });
const overview = {
  campaigns: [campaign("10001", "Mała", "ACTIVE", { results: results(100, 2, 300) }), campaign("10002", "Duża", "ACTIVE", { results: results(400, 4, 400) }),
    campaign("10003", "Wstrzymana bez wyników", "PAUSED"), campaign("10004", "Obca", "ACTIVE", { ours: false, results: results(999, 1, 10) })],
  resultsError: null,
  results: { period: { from: "2026-10-05", to: "2026-10-11" }, currency: "PLN", timezone: "Europe/Warsaw", storeCount: 1, unvalidated: 0, unmatched: { count: 0, revenue: 0 }, asOf: new Date().toISOString() },
};
const posts: { url: string; body: any }[] = [];
const serve = () => vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
  const u = String(url);
  if (init?.method === "POST") { posts.push({ url: u, body: JSON.parse(String(init.body)) }); return Response.json({ ok: true }); }
  if (u === "/api/meta/accounts") return Response.json({ defaultAccountId: A, accounts: [{ id: A, name: "Example — PL", metaAccountId: "act_1", status: "ACTIVE", currency: "PLN", linked: true }] });
  if (u.startsWith("/api/meta/campaigns")) return Response.json(overview);
  return Response.json({ ads: {} });
});
const names = () => [...host.querySelectorAll(".campaign-row .cell-name strong")].map((n) => n.textContent);
const click = async (el: Element | undefined | null) => { await act(async () => { (el as HTMLElement).click(); await flush(); }); };
// Widok kampanii: „Wszystkie” pokazuje wstrzymane, „Inne kampanie konta” — spoza panelu.
const option = (label: string) => [...host.querySelectorAll(".filter-option")].find((b) => b.textContent?.startsWith(label));
const tags = (row: Element | null) => row!.querySelector(".cell-tags")!.textContent!;

it("uses the configured account even with a saved sandbox and another account first", async () => {
  localStorage.setItem("kampanie-konto", "sandbox");
  const transport = serve();
  const original = transport.getMockImplementation()!;
  transport.mockImplementation(async (url, init) => String(url) === "/api/meta/accounts"
    ? Response.json({ defaultAccountId: A, accounts: [
      { id: "sandbox", name: "Prywatny sandbox reklam", status: "ACTIVE", currency: "PLN" },
      { id: A, name: "AI Dropshipping — Reklamy", status: "ACTIVE", currency: "PLN" },
    ] }) : original(url, init));
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  const reads = transport.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/api/meta/campaigns"));
  expect(reads.length).toBeGreaterThan(0);
  expect(reads.every((url) => url.includes(`accountId=${A}&`))).toBe(true);
  expect(host.querySelector('[title="Konto reklamowe"]')).toBeNull();
  expect(host.textContent).not.toContain("Prywatny sandbox reklam");
});

it("shows an account error rather than falling back to a sandbox when the default is missing", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ defaultAccountId: A,
    accounts: [{ id: "sandbox", name: "Prywatny sandbox reklam", status: "ACTIVE", currency: "PLN" }] }));
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  expect(host.textContent).toContain("Skonfigurowane konto AI Dropshipping jest niedostępne.");
  expect(transport.mock.calls.some(([url]) => String(url).startsWith("/api/meta/campaigns"))).toBe(false);
});

it("shows our running campaigns sorted by spend with Stripe totals, and sorts on header click", async () => {
  posts.length = 0; const transport = serve();
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  expect(transport.mock.calls.some(([u]) => String(u) === `/api/meta/campaigns?accountId=${A}&preset=last_7d`)).toBe(true);
  // Obca kampania konta i wstrzymana są schowane; najpierw największy wydatek.
  expect(names()).toEqual(["Duża", "Mała"]);
  const kpis = [...host.querySelectorAll(".stat-strip dd")].map((k) => k.childNodes[0].textContent!.replace(/\s/g, " "));
  expect(kpis).toEqual(["500,00 zł", "700,00 zł", "1,40×", "83,33 zł"]);
  expect(host.querySelector("tfoot")!.textContent!.replace(/\s/g, " ")).toContain("700,00 zł");
  await click([...host.querySelectorAll("th button")].find((b) => b.textContent === "ROAS"));
  expect(names()).toEqual(["Mała", "Duża"]);
  // Wyłączone są schowane, dopóki nie wybierzesz „Widok: wszystkie”.
  expect(names()).not.toContain("Wstrzymana bez wyników");
  await click(option("Wszystkie"));
  expect(names()).toContain("Wstrzymana bez wyników");
  await click(option("Inne kampanie konta"));
  expect(names()).toContain("Obca");
});

it("pauses at once, resumes only after confirming, and saves budgets in grosze with a check on big raises", async () => {
  posts.length = 0; serve();
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  await click(host.querySelector("[aria-label='Wstrzymaj: Mała']"));
  expect(posts.at(-1)).toEqual({ url: "/api/meta/status", body: { accountId: A, level: "campaign", id: "10001", action: "pause" } });
  await click(option("Wszystkie"));
  await click(host.querySelector("[aria-label='Wznów: Wstrzymana bez wyników']"));
  expect(posts).toHaveLength(1);
  await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Wznowić?"));
  expect(posts.at(-1)!.body).toMatchObject({ id: "10003", action: "activate" });
  await click(host.querySelector("[aria-label='Zmień budżet: Duża']"));
  const input = host.querySelector<HTMLInputElement>(".budget-edit input")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "200,50"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { host.querySelector<HTMLFormElement>(".budget-edit")!.requestSubmit(); await flush(); });
  // 200,50 zł to ponad dwa razy więcej niż 80 zł — najpierw „Potwierdź”.
  expect(posts).toHaveLength(2);
  expect(host.querySelector(".budget-edit button[type=submit]")!.textContent).toBe("Potwierdź");
  await act(async () => { host.querySelector<HTMLFormElement>(".budget-edit")!.requestSubmit(); await flush(); });
  expect(posts.at(-1)).toEqual({ url: "/api/meta/budget", body: { accountId: A, level: "adset", id: "100029", dailyBudget: 20050 } });
  expect(host.textContent!.replace(/\s/g, " ")).toContain("Nowy budżet dzienny: Duża — 200,50 zł");
});

// Kampania z panelu — wyniki zestawów, automat wyłączania z progami i nowy zestaw w istniejącej kampanii.
it("shows the auto-stop rules and decisions, edits ad set thresholds and adds an ad set to a panel campaign", async () => {
  const sent: { url: string; body: any }[] = [];
  const panel = campaign("20001", "Przykładowo — sprzedaż", "ACTIVE", { results: results(150, 0, 0), budget: null,
    adSets: [{ id: "200011", name: "Przykładowo — PL — wideo", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: 5000 }, { id: "200012", name: "Przykładowo — PL — zdjęcia", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 5000 }],
    ads: [{ id: "2000111", name: "W1", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: null, adSetId: "200011", thumbnail: null },
      { id: "2000121", name: "Z1", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null, adSetId: "200012", thumbnail: null },
      { id: "2000122", name: "Z2", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null, adSetId: "200012", thumbnail: null }] });
  const app = { autostop: { mode: "on", defaults: { enabled: true, noSaleSpendX: 1, roasCheckSpendX: 3, minRoas: null } }, campaigns: { "20001": {
    launchId: "l-1", productId: "p-1", marketId: "pl-PL", basis: { price: 13999, currency: "PLN", breakevenRoas: 1.85, loss: false, reason: null }, override: null,
    adSets: { "200011": { pausedAt: "2026-10-20T12:00:00.000Z", windowFrom: "2026-10-18T10:00:00.000Z" } },
    decisions: [{ id: 1, adSetId: "200011", action: "pause", rule: "no_sale", result: "paused", reason: "Wydał 150,00 zł bez zakupu (próg 139,99 zł = 1× ceny produktu).", error: null, at: "2026-10-20T12:00:00.000Z" }],
    appends: [] } } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const u = String(url);
    if (init?.method === "POST") { const body = JSON.parse(String(init.body)); sent.push({ url: u, body });
      return u === "/api/meta/adsets" ? Response.json({ append: { id: "ap1", name: "Przykładowo — PL — zdjęcia — 2026-10-20 15:00", status: "completed", adSetId: "200013", dailyBudget: body.dailyBudget, error: null, failures: [], createdAt: "" } }, { status: 201 }) : Response.json({ ok: true }); }
    if (u === "/api/meta/accounts") return Response.json({ defaultAccountId: A, accounts: [{ id: A, name: "Example — PL", metaAccountId: "act_1", status: "ACTIVE", currency: "PLN", linked: true }] });
    if (u.startsWith("/api/meta/campaigns")) return Response.json({ ...overview, campaigns: [panel], app });
    if (u.startsWith("/api/meta/ad-results")) return Response.json({ ads: { "2000111": { spend: 150, impressions: 5000, clicks: 50, purchases: 0, purchaseValue: 0, ctr: 0.01, cpc: 3, cpa: null },
      "2000121": { spend: 20, impressions: 1000, clicks: 20, purchases: 1, purchaseValue: 139.99, ctr: 0.02, cpc: 1, cpa: 20 }, "2000122": { spend: 10, impressions: 1000, clicks: 10, purchases: 0, purchaseValue: 0, ctr: 0.01, cpc: 1, cpa: null } } });
    if (u.startsWith("/api/meta/launch/options")) return Response.json({ product: { id: "p-1", name: "Kompresor", brand: "Przykładowo" }, store: { id: "s", liveUrl: "https://przykladowo.example/", ready: true },
      account: { id: A, name: "Konto", currency: "PLN", ready: true, blockers: [] }, accountError: null, launches: [], adPage: { id: "1000000000000004", name: "Przykładowo", url: null },
      creatives: [{ assetId: "a0000000-0000-4000-8000-000000000001", source: "own", label: "Własna 1", media: "image", headline: "Opona", primaryText: "", url: "/i" }] });
    return Response.json({}, { status: 404 });
  });
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  expect(tags(host.querySelector(".campaign-row"))).toContain("Automat wstrzymał 1 zestaw");
  await click(host.querySelector("[aria-label='Pokaż reklamy: Przykładowo — sprzedaż']"));
  // Kampania z panelu ma link do panelu produktu w bloku automatu.
  expect(host.querySelector(".automat-head a")!.getAttribute("href")).toBe("#/products/p-1/campaign");
  // Zestaw wstrzymany przez automat widać w „Widok: wszystkie” także wtedy, gdy kampania działa.
  await click(option("Wszystkie"));
  expect(host.querySelector(".automat-head")!.textContent).toContain("włączony");
  const rules = host.querySelector(".automat-rules")!.textContent!.replace(/\s/g, " ");
  expect(rules).toContain("Bez zakupupauza po wydaniu 139,99 zł (1× ceny)");
  expect(rules).toContain("ROAS poniżej 1,85 — próg opłacalnościpauza po wydaniu 419,97 zł (3× ceny)");
  expect(host.querySelector(".automat-log")!.textContent).toContain("Wstrzymany · Przykładowo — PL — wideo: Wydał 150,00 zł bez zakupu");
  // Wiersz zestawu ma sumę jego reklam (zakupy według Meta) i stan automatu.
  const rows = [...host.querySelectorAll(".adset-row")];
  expect(rows[1].textContent!.replace(/\s/g, " ")).toContain("30,00 zł");
  expect(tags(rows[0])).toContain("automat wstrzymał");
  // Własne progi zestawu.
  await click(host.querySelector("[aria-label='Progi automatu: Przykładowo — PL — zdjęcia']"));
  const form = host.querySelector<HTMLFormElement>("form[aria-label='Progi automatu zestawu']")!;
  const field = form.querySelectorAll<HTMLInputElement>("input[inputmode=decimal]")[0];
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "1,5"); field.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { form.requestSubmit(); await flush(); });
  expect(sent.at(-1)).toEqual({ url: "/api/meta/autostop/rules", body: { scope: "adset", id: "200012", campaignId: "20001", enabled: true, noSaleSpendX: 1.5, roasCheckSpendX: 3, minRoas: null } });
  // Nowy zestaw: kreacja, budżet, potwierdzenie.
  await click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Nowy zestaw")));
  await click(host.querySelector("[aria-label='Wybierz: Własna 1']"));
  // Nowy zestaw idzie ze Strony marki produktu.
  expect(host.querySelector(".append-panel")!.textContent).toContain("reklamy ze Strony „Przykładowo”");
  // Domyślnie wstrzymany: „Uruchom zestaw od razu” odznaczone, z opisem, jak go potem uruchomić.
  expect(host.querySelector(".append-panel")!.textContent).toContain("Odznaczone: zestaw i jego reklamy powstaną wstrzymane. Uruchomisz je ▶ „Wznów” przy zestawie.");
  const add = () => host.querySelector<HTMLButtonElement>(".append-foot button")!;
  await click(add());
  expect(sent.filter((s) => s.url === "/api/meta/adsets")).toHaveLength(0);
  expect(add().textContent!.replace(/\s/g, " ")).toContain("Potwierdź · dodaj wstrzymany");
  await click(add());
  expect(sent.filter((s) => s.url === "/api/meta/adsets")).toEqual([{ url: "/api/meta/adsets", body: { launchId: "l-1", assetIds: ["a0000000-0000-4000-8000-000000000001"], dailyBudget: 5000, activate: false, requestId: expect.stringMatching(/^[0-9a-f-]{36}$/) } }]);
  expect(host.textContent).toContain("Zestaw dodany");
});

// Kampania z panelu powstaje wstrzymana; „Wznów” w Kampaniach ją uruchamia. Start z kampanią w Meta
// serwer dokańcza sam — bez „Nieudany start”; nota tylko, gdy po 3 próbach czegoś brakuje (jeden powód i „Wznów”).
it("keeps a paused-created panel campaign in view until its first resume; an incomplete campaign gets one concrete reason and „Wznów”", async () => {
  const sent: { url: string; body: any }[] = [];
  const waiting = campaign("30001", "Wędrówka — sprzedaż", "PAUSED", { budget: null,
    adSets: [{ id: "300011", name: "Wędrówka — PL — zdjęcia", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: 5000 }],
    ads: [{ id: "3000111", name: "R1", status: "PAUSED", effectiveStatus: "PAUSED", dailyBudget: null, adSetId: "300011", thumbnail: null }] });
  const broken = campaign("52000000000001", "Wędrówka — nieudany", "PAUSED", { budget: null,
    adSets: [{ id: "520000000000011", name: "WEDROWKA_PL_ZDJECIA", status: "ACTIVE", effectiveStatus: "CAMPAIGN_PAUSED", dailyBudget: 5000 }],
    ads: [{ id: "520000000000012", name: "WEDROWKA_PL_W11_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26", status: "ACTIVE", effectiveStatus: "CAMPAIGN_PAUSED", dailyBudget: null, adSetId: "520000000000011", thumbnail: null }] });
  const appOf = (launch: Record<string, unknown>) => ({ launchId: "l-" + String(launch.status), productId: "p-1", marketId: "pl-PL", basis: null, override: null, adSets: {}, decisions: [], appends: [], launch });
  const app = { autostop: { mode: "on", defaults: { enabled: true, noSaleSpendX: 1, roasCheckSpendX: 3, minRoas: null } }, campaigns: {
    "30001": appOf({ status: "completed", activate: false, startedAt: null, error: null, guard: null }),
    "52000000000001": appOf({ status: "failed", activate: true, startedAt: null, error: "Meta API rate limit reached", guard: { status: "PAUSED", before: "PAUSED", compensation: "FAILED", paused: false, checkedAt: "2026-10-28T12:00:00Z" },
      issue: "Brakuje reklam: 1/10 — Meta odrzuca (konto act_1000000000000001)" }) } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    const u = String(url);
    if (init?.method === "POST") { sent.push({ url: u, body: JSON.parse(String(init.body)) }); return Response.json({ ok: true }); }
    if (u === "/api/meta/accounts") return Response.json({ defaultAccountId: A, accounts: [{ id: A, name: "Example — PL", metaAccountId: "act_1", status: "ACTIVE", currency: "PLN", linked: true }] });
    if (u.startsWith("/api/meta/campaigns")) return Response.json({ ...overview, campaigns: [waiting, broken, campaign("10003", "Wstrzymana bez wyników", "PAUSED")], app });
    return Response.json({ ads: {} });
  });
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  // W widoku „Działające” widać tylko kampanię czekającą na start.
  expect(names()).toEqual(["Wędrówka — sprzedaż"]);
  expect(tags(host.querySelector(".campaign-row"))).toContain("Czeka na start");
  await click(host.querySelector("[aria-label='Wznów: Wędrówka — sprzedaż']"));
  expect(sent).toHaveLength(0);
  await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Wznowić?"));
  expect(sent.at(-1)).toEqual({ url: "/api/meta/status", body: { accountId: A, level: "campaign", id: "30001", action: "activate" } });
  // Zestaw wznawiany osobno idzie z kampanią — serwer obudzi jego reklamy.
  await click(host.querySelector("[aria-label='Pokaż reklamy: Wędrówka — sprzedaż']"));
  await click(option("Wszystkie"));
  await click(host.querySelector("[aria-label='Wznów: Wędrówka — PL — zdjęcia']"));
  await click([...host.querySelectorAll("button")].find((b) => b.textContent === "Wznowić?"));
  expect(sent.at(-1)).toEqual({ url: "/api/meta/status", body: { accountId: A, level: "adset", id: "300011", action: "activate", campaignId: "30001" } });
  // Niepełna kampania: bez oznaczenia „Nieudany start” w wierszu; w panelu automatu jeden konkretny powód i „Wznów”, bez „Nowego zestawu”.
  const row = [...host.querySelectorAll(".campaign-row")].find((r) => r.textContent?.includes("Wędrówka — nieudany"))!;
  expect(host.textContent).not.toContain("Nieudany start");
  expect(row.querySelectorAll(".cell-tag[data-tone]")).toHaveLength(0);
  await click(row.querySelector("[aria-label='Pokaż reklamy: Wędrówka — nieudany']"));
  const panel = [...host.querySelectorAll(".automat-panel")].find((p) => p.textContent?.includes("Kampania niepełna"))!;
  expect(panel.textContent).toContain("Brakuje reklam: 1/10 — Meta odrzuca (konto act_1000000000000001)");
  expect(panel.textContent).not.toContain("Nowy zestaw");
  await click([...panel.querySelectorAll("button")].find((b) => b.textContent === "Wznów"));
  expect(sent.at(-1)).toEqual({ url: "/api/meta/launch/complete", body: { launchId: "l-failed" } });
  // Zestaw i reklama pod wstrzymaną kampanią: przygaszone, bez „Wstrzymany wyżej” i bez „Zestaw reklam” w każdym wierszu.
  const set = [...host.querySelectorAll(".adset-row")].find((r) => r.textContent?.includes("WEDROWKA_PL_ZDJECIA"))!;
  const ad = [...host.querySelectorAll(".ad-row")].find((r) => r.textContent?.includes("WEDROWKA_PL_W11"))!;
  expect([set.getAttribute("data-off"), ad.getAttribute("data-off")]).toEqual(["true", "true"]);
  expect(host.textContent).not.toContain("wyżej");
  expect(host.textContent).not.toContain("Zestaw reklam");
  // Długi kod reklamy w jednej linii, pełny w podpowiedzi.
  expect(ad.querySelector(".ad-title")!.getAttribute("title")).toBe("WEDROWKA_PL_W11_NOWA_ZDJ-4X5_BRAK_POSTER_BRAK_BRAK_2026-10-26");
});

// Osobna kampania na każdy kraj — w Kampaniach flaga kraju przy nazwie kampanii z panelu, bez zmiany układu wiersza.
it("shows the country flag next to a panel campaign's name and nothing extra for campaigns from outside the panel", async () => {
  const appOf = (marketId: string) => ({ launchId: `l-${marketId}`, productId: "p-1", marketId, basis: null, override: null, adSets: {}, decisions: [], appends: [],
    launch: { status: "completed", activate: false, startedAt: "2026-10-30T09:00:00Z", error: null, guard: null } });
  const app = { autostop: { mode: "on", defaults: { enabled: true, noSaleSpendX: 1, roasCheckSpendX: 3, minRoas: null } }, campaigns: { "10001": appOf("de-DE"), "10002": appOf("fr-BE") } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    const u = String(url);
    if (u === "/api/meta/accounts") return Response.json({ defaultAccountId: A, accounts: [{ id: A, name: "Example — PL", metaAccountId: "act_1", status: "ACTIVE", currency: "PLN", linked: true }] });
    if (u.startsWith("/api/meta/campaigns")) return Response.json({ ...overview, campaigns: overview.campaigns.map((c) => c.id === "10004" ? { ...c, ours: true } : c), app });
    return Response.json({ ads: {} });
  });
  await act(async () => { root.render(<CampaignsPage />); await flush(); });
  const row = (name: string) => [...host.querySelectorAll(".campaign-row")].find((r) => r.querySelector(".cell-name strong")!.textContent === name)!;
  // Nazwa zostaje w tym samym <strong> (sortowanie, szukanie, skróty), flaga stoi obok w jednej linii.
  expect(names()).toEqual(["Obca", "Duża", "Mała"]);
  expect(row("Mała").querySelector(".cell-name-line .market-flag-emoji")!.textContent).toBe("🇩🇪");
  expect(row("Duża").querySelector(".cell-name-line .market-flag")!.textContent).toContain("🇧🇪");
  expect(row("Duża").querySelector(".cell-name-line .market-flag small")!.textContent).toBe("FR");
  expect(row("Obca").querySelector(".market-flag")).toBeNull();
  expect(row("Obca").querySelector(".cell-name > strong")).not.toBeNull();
});
