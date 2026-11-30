import { afterEach, beforeEach, expect, it, vi } from "vitest";
// Zapis startu kampanii (meta_launches.started_at) bez bazy: atrapa zapisuje zapytania.
const queries = vi.hoisted(() => [] as { sql: string; params: unknown[] }[]);
vi.mock("./db", () => ({ baza: () => ({ query: async (sql: string, params: unknown[] = []) => { queries.push({ sql, params }); return { rows: [], rowCount: 0 }; } }) }));
import { aggregateAds, mergeCampaigns, parseHierarchy, setBudget, setStatus } from "./meta-ads";
import { metaApi } from "./meta-routes";
import { clearMetaAccountCache } from "./meta-link";

const ACCOUNT = "7c1f3a52-9d0e-4b7a-8f61-2a4c5e6d7b80";
let calls: { method: string; path: string; body: unknown }[] = [];
let hierarchy: unknown = { adSets: [] };
beforeEach(() => {
  calls = []; queries.length = 0;
  vi.stubEnv("META_BFF_URL", "http://bff.test");
  vi.stubEnv("META_BFF_AUTH_TOKEN", "t");
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("http://bff.test", "");
    calls.push({ method: String(init.method), path, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json(path.endsWith("/hierarchy") ? hierarchy : { ok: true });
  }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it("returns the configured launch account independently of account ordering", async () => {
  vi.stubEnv("META_ACCOUNT_ID", ACCOUNT); clearMetaAccountCache();
  const sandbox = "2658fa0d-5f9f-4ced-b5c5-4670fcbd8641";
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json(url.endsWith(`/accounts/${ACCOUNT}`)
    ? { id: ACCOUNT, name: "AI Dropshipping — Reklamy", status: "ACTIVE", pixelId: "pixel", pageId: "page" }
    : [{ id: sandbox, name: "A sandbox", status: "ACTIVE" }, { id: ACCOUNT, name: "AI Dropshipping — Reklamy", status: "ACTIVE" }])));
  try {
    const response = await metaApi(new Request("http://panel.test/api/meta/accounts"));
    const data = await response!.json();
    expect(response!.status).toBe(200);
    expect(data.defaultAccountId).toBe(ACCOUNT);
    expect(data.accounts.map((a: any) => a.id)).toEqual([sandbox, ACCOUNT]);
  } finally { clearMetaAccountCache(); }
});

it("reads ad sets and ads from both hierarchy shapes and keeps only https thumbnails", () => {
  const h = parseHierarchy({
    adSets: [{ adSet: { id: "12001", name: "PL", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 8000 },
      ads: [{ id: "13001", name: "Hook", status: "PAUSED", creative: { thumbnailUrl: "https://cdn.test/a.jpg" } }, { id: "x", name: "bez id Meta" }] }],
    unassignedAds: [{ id: "13002", name: "Luźna", status: "ACTIVE", thumbnailUrl: "http://cdn.test/b.jpg" }],
  });
  expect(h.adSets).toEqual([{ id: "12001", name: "PL", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: 8000 }]);
  expect(h.ads.map((a) => [a.id, a.adSetId, a.thumbnail])).toEqual([["13001", "12001", "https://cdn.test/a.jpg"], ["13002", null, null]]);
  expect(parseHierarchy(null)).toEqual({ adSets: [], ads: [], campaign: null });
  // Sama kampania z tej samej odpowiedzi (faktyczny stan).
  expect(parseHierarchy({ campaign: { id: "52000000000077", name: "TUPIK", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null }, adSets: [] }).campaign)
    .toEqual({ id: "52000000000077", name: "TUPIK", status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: null });
});

it("merges Meta state, budget place and Stripe results into one row per campaign", () => {
  const sales = (campaignId: string, gross: number, refunded = 0, currency = "pln") => ({ campaignId, currency, count: 1, checked: 1, gross, refunded, pendingRefund: 0, disputed: 0 });
  const row = (id: string, spend: number, s: ReturnType<typeof sales>[]) => ({ id, name: `K${id}`, spend, impressions: 1000, clicks: 50, purchases: 2, purchaseValue: 0,
    sales: s, payments: s.reduce((n, x) => n + x.count, 0), complete: true, ctr: 0.05, cpc: spend / 50, cpa: spend / Math.max(1, s.length), roas: null });
  const report: any = { account: { currency: "PLN" }, rows: [row("101", 100, [sales("101", 25000, 5000)]), row("102", 50, [sales("102", 1000, 0, "eur")]), row("199", 30, [])] };
  const items = [
    { id: "101", name: "CBO", status: "ACTIVE", effectiveStatus: "ACTIVE", objective: "OUTCOME_SALES", dailyBudget: "25000", businessBinding: { status: "VERIFIED", productId: "p1" } },
    { metaCampaignId: "102", campaignName: "Jeden zestaw", status: "PAUSED" },
    { id: "103", name: "Dwa zestawy", status: "ACTIVE" },
  ];
  const sets = (budgets: (number | null)[]) => ({ adSets: budgets.map((b, i) => ({ id: `20${i}00`, name: `Z${i}`, status: "ACTIVE", effectiveStatus: "ACTIVE", dailyBudget: b })), ads: [] });
  const out = mergeCampaigns(items, [sets([null]), sets([3000]), sets([2000, 1500])], report);
  expect(out.map((c) => [c.id, c.dailyBudget, c.budget])).toEqual([
    ["101", 25000, { level: "campaign", id: "101" }], ["102", 3000, { level: "adset", id: "20000" }], ["103", 3500, null], ["199", null, null]]);
  // Przychód = Stripe po zwrotach w walucie konta; inna waluta nie trafia do sumy jako złotówki.
  expect(out[0].results).toMatchObject({ revenue: 200, roas: 2, payments: 1 });
  expect(out[1].results).toMatchObject({ revenue: null, roas: null });
  expect([out[0].ours, out[0].productId, out[1].ours, out[1].name]).toEqual([true, "p1", false, "Jeden zestaw"]);
  // Zarchiwizowana kampania z wydatkiem w okresie zostaje w tabeli.
  expect(out[3]).toMatchObject({ status: "ARCHIVED", results: { spend: 30 } });
  expect(mergeCampaigns(items.slice(0, 1), [null], null)[0].results).toBeNull();
});

it("sums daily ad rows of one campaign", () => {
  const ads = aggregateAds([
    { campaignId: "101", adId: "13001", spend: "10.5", impressions: 1000, clicks: 20, purchases: 1 },
    { campaignId: "101", adId: "13001", spend: 9.5, impressions: "1000", clicks: "30", purchases: null },
    { campaignId: "999", adId: "13009", spend: 99 },
  ], "101");
  expect(Object.keys(ads)).toEqual(["13001"]);
  expect(ads["13001"]).toMatchObject({ spend: 20, impressions: 2000, clicks: 50, purchases: 1, ctr: 0.025, cpc: 0.4, cpa: 20 });
});

it("wakes a fully paused campaign's ad sets and ads on first resume, but not a deliberately paused part", async () => {
  hierarchy = { adSets: [{ adSet: { id: "20001", status: "PAUSED" }, ads: [{ id: "30001", status: "PAUSED" }, { id: "30002", status: "ACTIVE" }] }] };
  expect(await setStatus(ACCOUNT, "campaign", "10001", "activate")).toEqual({ ok: true, woken: { adSets: 1, ads: 1 } });
  expect(calls.filter((c) => c.method === "POST").map((c) => c.path)).toEqual([
    `/bff/meta/accounts/${ACCOUNT}/campaigns/10001/activate`, `/bff/meta/accounts/${ACCOUNT}/adsets/20001/activate`, `/bff/meta/accounts/${ACCOUNT}/ads/30001/activate`]);
  expect(calls.find((c) => c.method === "POST")!.body).toBeUndefined();
  calls = [];
  hierarchy = { adSets: [{ adSet: { id: "20001", status: "ACTIVE" }, ads: [] }, { adSet: { id: "20002", status: "PAUSED" }, ads: [{ id: "30003", status: "PAUSED" }] }] };
  expect((await setStatus(ACCOUNT, "campaign", "10001", "activate")).woken).toEqual({ adSets: 0, ads: 0 });
  calls = [];
  await setStatus(ACCOUNT, "ad", "30003", "pause");
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`POST /bff/meta/accounts/${ACCOUNT}/ads/30003/pause`]);
  // Pierwsze „Wznów” kampanii to jej start w panelu (czeka na start → uruchomiona); pauza niczego nie zapisuje.
  expect(queries.map((q) => [q.sql.replace(/\s+/g, " "), q.params])).toEqual([
    ["UPDATE meta_launches SET started_at=now(),updated_at=now() WHERE meta_campaign_id=$1 AND started_at IS NULL", ["10001"]],
    ["UPDATE meta_launches SET started_at=now(),updated_at=now() WHERE meta_campaign_id=$1 AND started_at IS NULL", ["10001"]]]);
});

// Kampania z panelu powstaje wstrzymana — w całości, razem z zestawami i reklamami (exchange publish=false).
it("starts a paused-created panel campaign on its first resume: wakes every ad set and ad", async () => {
  hierarchy = { adSets: [{ adSet: { id: "20001", status: "PAUSED" }, ads: [{ id: "30001", status: "PAUSED" }, { id: "30002", status: "PAUSED" }] },
    { adSet: { id: "20002", status: "PAUSED" }, ads: [{ id: "30003", status: "PAUSED" }] }] };
  expect(await setStatus(ACCOUNT, "campaign", "10001", "activate")).toEqual({ ok: true, woken: { adSets: 2, ads: 3 } });
  expect(calls.filter((c) => c.method === "POST").map((c) => c.path.replace(`/bff/meta/accounts/${ACCOUNT}/`, ""))).toEqual([
    "campaigns/10001/activate", "adsets/20001/activate", "adsets/20002/activate", "ads/30001/activate", "ads/30002/activate", "ads/30003/activate"]);
});

it("resuming a paused-created ad set wakes its own ads only, and leaves them when one already runs", async () => {
  hierarchy = { adSets: [{ adSet: { id: "20001", status: "ACTIVE" }, ads: [{ id: "30001", status: "ACTIVE" }] },
    { adSet: { id: "20002", status: "PAUSED" }, ads: [{ id: "30002", status: "PAUSED" }, { id: "30003", status: "PAUSED" }] }] };
  expect(await setStatus(ACCOUNT, "adset", "20002", "activate", "10001")).toEqual({ ok: true, woken: { adSets: 0, ads: 2 } });
  expect(calls.filter((c) => c.method === "POST").map((c) => c.path.replace(`/bff/meta/accounts/${ACCOUNT}/`, ""))).toEqual([
    "adsets/20002/activate", "ads/30002/activate", "ads/30003/activate"]);
  calls = [];
  hierarchy = { adSets: [{ adSet: { id: "20002", status: "PAUSED" }, ads: [{ id: "30002", status: "ACTIVE" }, { id: "30003", status: "PAUSED" }] }] };
  expect((await setStatus(ACCOUNT, "adset", "20002", "activate", "10001")).woken).toEqual({ adSets: 0, ads: 0 });
  // Bez kampanii (stary klient) — samo wznowienie zestawu, bez odczytu hierarchii.
  calls = [];
  await setStatus(ACCOUNT, "adset", "20002", "activate");
  expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([`POST /bff/meta/accounts/${ACCOUNT}/adsets/20002/activate`]);
  expect(queries).toEqual([]);
});

it("changes the daily budget of a CBO campaign or an ad set within safe limits", async () => {
  await setBudget(ACCOUNT, "campaign", "10001", 25000);
  await setBudget(ACCOUNT, "adset", "20001", 370);
  expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
    ["PATCH", `/bff/meta/accounts/${ACCOUNT}/campaigns/10001`, { dailyBudget: 25000 }],
    ["POST", `/bff/meta/accounts/${ACCOUNT}/adsets/20001/budget`, { dailyBudget: 370 }]]);
  for (const bad of [369, 2_000_001, 12.5, Number.NaN]) await expect(setBudget(ACCOUNT, "adset", "20001", bad)).rejects.toThrow("od 3,70 zł do 20 000 zł");
  expect(calls).toHaveLength(2);
});

it("validates panel requests before calling Meta and reports missing configuration as 503", async () => {
  const post = (path: string, body: unknown) => metaApi(new Request(`http://panel.test${path}`, { method: "POST", body: JSON.stringify(body) }));
  expect((await post("/api/meta/status", { accountId: "zle", level: "campaign", id: "10001", action: "pause" }))!.status).toBe(400);
  expect((await post("/api/meta/status", { accountId: ACCOUNT, level: "konto", id: "10001", action: "pause" }))!.status).toBe(400);
  expect((await post("/api/meta/status", { accountId: ACCOUNT, level: "ad", id: "../x", action: "pause" }))!.status).toBe(400);
  expect((await post("/api/meta/status", { accountId: ACCOUNT, level: "adset", id: "20002", action: "activate", campaignId: "../x" }))!.status).toBe(400);
  expect((await post("/api/meta/budget", { accountId: ACCOUNT, level: "ad", id: "10001", dailyBudget: 5000 }))!.status).toBe(400);
  expect((await metaApi(new Request(`http://panel.test/api/meta/campaigns?accountId=${ACCOUNT}&preset=rok`)))!.status).toBe(400);
  expect(calls).toHaveLength(0);
  const ok = await post("/api/meta/budget", { accountId: ACCOUNT, level: "adset", id: "20001", dailyBudget: 5000 });
  expect([ok!.status, await ok!.json()]).toEqual([200, { ok: true, dailyBudget: 5000 }]);
  vi.stubEnv("META_BFF_URL", ""); vi.stubEnv("ALIEXPRESS_BFF_URL", "");
  const missing = await metaApi(new Request("http://panel.test/api/meta/accounts"));
  expect(missing!.status).toBe(503);
  expect(await metaApi(new Request("http://panel.test/api/products"))).toBeNull();
});
