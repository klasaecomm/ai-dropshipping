// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "./App";
import { ProductWorkspace } from "./components/product-workspace";
import { CampaignsPage } from "./components/campaigns";
import { SalesPage } from "./components/sales";
import { StoreInbox } from "./components/mail";
import type { Order, OrdersData } from "./lib/commerce";

// Wszystko wokół produktu: Kampania, Sprzedaż i Poczta jako zakładki produktu, filtr „Produkt” na stronach
// Kampanie, Sprzedaż i Poczta oraz „Szukaj z AI” jako panel w Produktach (dawne adresy przekierowują).
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element | null | undefined) => { await act(async () => { (el as HTMLElement).click(); }); await flush(); };
const option = (label: string) => [...host.querySelectorAll(".filter-option")].find((b) => b.textContent?.startsWith(label));
const hours = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const order = (id: string, product: string, extra: Partial<Order> = {}): Order => ({ id, created_at: hours(2), status: "payment_succeeded", currency: "pln", total_amount: 10000, quantity: 1,
  product_id: product, store_id: "s1", customer_name: "Anna Kowalska", customer_email: "anna@example.com", customer_phone: null, shipping_address: null, paid_at: hours(1), fulfilled_at: null,
  tracking_number: null, tracking_status: null, aliexpress_order_id: null, aliexpress_status: null, last_error: null, aliexpress_sync_error: null,
  confirmation_email_sent_at: null, tracking_email_sent_at: null, last_email_error: null, financial_hold: false, product_cost_amount: 3000, shipping_cost_amount: 500, ...extra });
const sales: OrdersData = {
  orders: [order("a1000000-0000-4000-8000-000000000001", "c1"), order("a2000000-0000-4000-8000-000000000002", "c1"), order("a3000000-0000-4000-8000-000000000003", "c2", { total_amount: 20000 })],
  payments: ["1", "2", "3"].map((n) => ({ id: `pay${n}`, store_order_id: `a${n}000000-0000-4000-8000-00000000000${n}`, livemode: true })),
  products: [{ id: "c1", name: "Szlafrok", thumbnail_url: null, panel_product_id: "p1" }, { id: "c2", name: "Pianka", thumbnail_url: null, panel_product_id: "p2" }],
  stores: [{ id: "s1", fulfillment_mode: "auto", payment_mode: "live", live_url: "https://przykladowo.example/", brand_name: "Przykładowo" }], jobs: [],
};
const detail = { product: { id: "p1", name: "Szlafrok" }, stages: [], sessions: [], assets: [] };
const mail = { messages: [{ id: "m1", subject: "Pytanie o rozmiar", sender: "anna@example.com", recipient: "kontakt@przykladowo.example", domain: "przykladowo.example", direction: "in", state: "received", created_at: hours(1), product_id: "p1" }],
  products: [{ id: "p1", name: "Szlafrok", total: 1, unread: 1 }, { id: "p2", name: "Pianka", total: 2, unread: 0 }] };
type Call = { url: string; body: any };
function serve(extra: (url: string, body: any) => unknown = () => undefined) {
  const calls: Call[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input), body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body });
    const own = extra(url, body);
    if (own !== undefined) return Response.json(own);
    if (url === "/api/products/p1") return Response.json(detail);
    if (url === "/api/products/p1/summary") return Response.json({ orders: 2, unread: 1 });
    if (url.startsWith("/api/commerce/orders")) return Response.json(url.includes("product=p1") ? { ...sales, orders: sales.orders.slice(0, 2), payments: sales.payments.slice(0, 2), products: sales.products.slice(0, 1) } : sales);
    if (url === "/api/meta/launch/products") return Response.json({ products: [{ id: "p1", name: "Szlafrok", brand: "Przykładowo", liveUrl: null, ready: false }] });
    if (url.startsWith("/api/meta/launch/options")) return Response.json({ product: { id: "p1", name: "Szlafrok", brand: "Przykładowo" }, store: null, account: null, accountError: null, creatives: [], launches: [] });
    if (url === "/api/store-builder" && body?.action === "inbox_list") return Response.json(body.product_id ? { ...mail, messages: mail.messages.filter((m) => m.product_id === body.product_id) } : mail);
    return Response.json({});
  });
  return calls;
}
const tab = (label: string) => host.querySelector<HTMLButtonElement>(`nav[aria-label="Produkt"] button[aria-label="${label}"]`);

it("produkt: grupa „Na rynku” z Kampanią, Sprzedażą i Pocztą; liczby zamówień i nieprzeczytanych; Sprzedaż czyta tylko zamówienia produktu", async () => {
  const calls = serve();
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="sales" onBack={() => {}} />); });
  await flush();
  const group = host.querySelector('nav[aria-label="Produkt"] [role="group"][aria-label="Na rynku"]')!;
  expect([...group.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Kampania", "Sprzedaż2", "Poczta1"]);
  expect(tab("Sprzedaż produktu")!.getAttribute("aria-current")).toBe("page");
  expect(tab("Poczta produktu")!.querySelector(".tab-count")!.getAttribute("data-tone")).toBe("new");
  expect(tab("Sprzedaż produktu")!.title).toBe("Sprzedaż produktu: zamówienia: 2");
  await vi.waitFor(() => expect(host.querySelector(".sales-page .order-list")).not.toBeNull(), { timeout: 5000 });
  expect(calls.some((c) => c.url === "/api/commerce/orders?product=p1")).toBe(true);
  expect(calls.some((c) => c.url === "/api/commerce/orders")).toBe(false);
  expect(host.querySelectorAll(".order-list li")).toHaveLength(2);
  // W produkcie bez filtra „Produkt”, bez zestawienia produktów i bez „Otwórz produkt”.
  expect(host.querySelector(".sales-page .filter-menu")).toBeNull();
  expect(host.textContent).not.toContain("Otwórz produkt");
  // Etap trwający nie czyta sesji etapu.
  expect(calls.some((c) => c.url.startsWith("/api/sessions/"))).toBe(false);
});

it("produkt: Poczta pokazuje tylko wiadomości sklepów produktu, a Kampania — panel kampanii bez wyboru produktu i powrotu", async () => {
  const onTab = vi.fn();
  const calls = serve();
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="mail" onBack={() => {}} onTab={onTab} />); });
  await vi.waitFor(() => expect(host.querySelector(".mail-page .mail-list")).not.toBeNull(), { timeout: 5000 });
  expect(calls.find((c) => c.body?.action === "inbox_list")!.body).toEqual({ action: "inbox_list", product_id: "p1" });
  expect(host.querySelector(".mail-list")!.textContent).toContain("Pytanie o rozmiar");
  expect(host.textContent).not.toContain("Wspólna skrzynka sklepów");
  await click(tab("Kampania"));
  expect(onTab).toHaveBeenCalledWith("campaign");
  await vi.waitFor(() => expect(host.querySelector(".campaign-panel .cp-top")).not.toBeNull(), { timeout: 5000 });
  expect(calls.some((c) => c.url === "/api/meta/launch/options?productId=p1")).toBe(true);
  expect(host.querySelector(".cp-product")).toBeNull();
  expect([...host.querySelectorAll(".campaign-panel button")].some((b) => b.textContent?.includes("Kampanie"))).toBe(false);
});

it("Sprzedaż: zestawienie „Produkty” z zamówieniami, przychodem i marżą; filtr „Produkt” zawęża liczby i listę i zostaje w karcie", async () => {
  serve();
  await act(async () => { root.render(<SalesPage onOpenProduct={() => {}} />); });
  await flush();
  const fold = host.querySelector(".pane-side .fold")!;
  expect(fold.querySelector("summary")!.textContent).toContain("Produkty");
  const rows = [...fold.querySelectorAll("li")].map((li) => li.textContent!.replace(/\s/g, " "));
  expect(rows[0]).toContain("Szlafrok");expect(rows[0]).toContain("200,00 zł");expect(rows[0]).toContain("2 zamówienia · marża 130,00 zł");
  expect(rows[1]).toContain("Pianka");expect(rows[1]).toContain("1 zamówienie · marża 165,00 zł");
  expect(host.querySelectorAll(".order-list li")).toHaveLength(3);
  await click(fold.querySelector("li button"));
  expect(host.querySelector(".pane-side .filter-menu summary")!.textContent).toContain("Produkt: Szlafrok");
  expect(host.querySelectorAll(".order-list li")).toHaveLength(2);
  expect(host.querySelector(".pane-side .fold")).toBeNull();
  expect([...host.querySelectorAll(".kpi-value")].map((k) => k.textContent!.replace(/\s/g, " "))).toEqual(["200,00 zł", "2"]);
  expect(sessionStorage.getItem("sprzedaz-produkt")).toBe("c1");
  await click(option("Wszystkie"));
  expect(host.querySelectorAll(".order-list li")).toHaveLength(3);
});

it("Poczta: filtr „Produkt” z liczbą wiadomości czyta skrzynkę wybranego produktu", async () => {
  const call = vi.fn(async (body: any) => body.action === "inbox_list" ? (body.product_id ? { ...mail, messages: [] } : mail) : {});
  await act(async () => { root.render(<StoreInbox call={call} />); });
  await flush();
  expect(host.textContent).toContain("Wspólna skrzynka sklepów");
  expect(host.querySelector(".pane-side .filter-menu summary")!.textContent).toBe("Produkt");
  expect([...host.querySelectorAll(".filter-option")].map((o) => o.textContent)).toEqual(["Wszystkie3", "Szlafrok1", "Pianka2"]);
  await click(option("Pianka"));
  expect(call).toHaveBeenLastCalledWith({ action: "inbox_list", product_id: "p2" });
  expect(host.querySelector(".pane-side .filter-menu summary")!.textContent).toBe("Produkt: Pianka");
  expect(sessionStorage.getItem("poczta-produkt")).toBe("p2");
});

it("Kampanie: filtr „Produkt” obok okresu i widoku, a nazwa produktu przy kampanii prowadzi do jego zakładki Kampania", async () => {
  const A = "7c1f3a52-9d0e-4b7a-8f61-2a4c5e6d7b80";
  const campaign = (id: string, name: string) => ({ id, name, status: "ACTIVE", effectiveStatus: "ACTIVE", objective: null, ours: true, productId: null, dailyBudget: 8000, budget: null, adSets: [], ads: [], results: null });
  const app = (productId: string) => ({ launchId: productId, productId, marketId: "pl-PL", basis: null, override: null, adSets: {}, decisions: [], appends: [] });
  serve((url) => url === "/api/meta/accounts" ? { defaultAccountId: A, accounts: [{ id: A, name: "Konto", metaAccountId: "act_1", status: "ACTIVE", currency: "PLN", linked: true }] }
    : url.startsWith("/api/meta/campaigns") ? { campaigns: [campaign("10001", "Szlafrok PL"), campaign("10002", "Pianka PL")], resultsError: null, results: null,
      app: { autostop: null, campaigns: { "10001": app("p1"), "10002": app("p2") } }, products: [{ id: "p1", name: "Szlafrok" }, { id: "p2", name: "Pianka" }] } : undefined);
  await act(async () => { root.render(<CampaignsPage />); });
  await flush();
  const filters = [...host.querySelectorAll('.catalogue-filters[aria-label="Widok kampanii"] > .filter-menu > summary')].map((s) => s.textContent);
  expect(filters).toEqual(["Okres: 7 dni", "Widok: działające", "Produkt"]);
  const row = [...host.querySelectorAll(".campaign-row")].find((r) => r.querySelector("strong")?.textContent === "Szlafrok PL")!;
  const link = row.querySelector<HTMLAnchorElement>("a.cell-tag")!;
  expect(link.textContent).toBe("Szlafrok");
  expect(link.getAttribute("href")).toBe("#/products/p1/campaign");
  await click(option("Pianka"));
  expect([...host.querySelectorAll(".campaign-row .cell-name strong")].map((n) => n.textContent)).toEqual(["Pianka PL"]);
  expect(sessionStorage.getItem("kampanie-produkt")).toBe("p2");
});

it("Szukaj z AI: bez zakładki u góry, panel obok wąskiej listy; dawne #/search i #/campaigns/new/<produkt> przekierowują", async () => {
  serve((url) => url === "/api/me" ? { authenticated: true } : url === "/api/products" ? { products: [] } : url === "/api/search/sessions" ? { sessions: [], configured: true } : undefined);
  window.location.hash = "#/search";
  await act(async () => { root.render(<App />); });
  await flush();
  expect(window.location.hash).toBe("#/products/search");
  expect([...host.querySelectorAll(".main-nav a")].map((a) => a.textContent)).not.toContain("Szukaj z AI");
  await vi.waitFor(() => expect(host.querySelector('.product-panel[aria-label="Szukaj z AI"] h1')?.textContent).toBe("Szukaj z AI"), { timeout: 5000 });
  expect(host.querySelector(".catalogue[data-compact]")).not.toBeNull();
  expect(host.querySelector('.catalogue button[aria-label="Szukaj z AI"]')!.getAttribute("aria-pressed")).toBe("true");
  await click(host.querySelector('button[aria-label="Zamknij szukanie"]'));
  expect(window.location.hash).toBe("#/");
  expect(host.querySelector(".product-panel")).toBeNull();
  await click(host.querySelector('.catalogue button[aria-label="Szukaj z AI"]'));
  expect(window.location.hash).toBe("#/products/search");
  await act(async () => { window.location.hash = "#/campaigns/new/p1"; window.dispatchEvent(new HashChangeEvent("hashchange")); });
  await flush();
  expect(window.location.hash).toBe("#/products/p1/campaign");
  await vi.waitFor(() => expect(host.querySelector('.product-panel nav button[aria-label="Kampania"]')?.getAttribute("aria-current")).toBe("page"), { timeout: 5000 });
});
