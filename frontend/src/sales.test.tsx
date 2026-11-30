// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SalesPage } from "./components/sales";
import { orderNumber, orderState, saleOrders, supplierError, type Order, type OrdersData } from "./lib/commerce";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const hours = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const order = (id: string, extra: Partial<Order> = {}): Order => ({ id, created_at: hours(2), status: "payment_succeeded", currency: "pln", total_amount: 13999, quantity: 1,
  product_id: "p1", store_id: "s1", customer_name: "Anna Kowalska", customer_email: "anna@example.com", customer_phone: null,
  shipping_address: { fullName: "Anna Kowalska", addressLine1: "Długa 1", zipCode: "31-147", city: "Kraków", countryIsoCode: "PL" }, paid_at: hours(1), fulfilled_at: null,
  tracking_number: null, tracking_status: null, aliexpress_order_id: null, aliexpress_status: null, last_error: null, aliexpress_sync_error: null,
  confirmation_email_sent_at: null, tracking_email_sent_at: null, last_email_error: null, financial_hold: false, ...extra });

it("names each order's state and the one thing it needs from a human", () => {
  const ctx = { paymentId: "pay", test: false, manualStore: false };
  expect(orderState(order("1"), ctx)).toMatchObject({ label: "Opłacone", group: "active", step: 0 });
  expect(orderState(order("1", { status: "fulfilled", aliexpress_order_id: "82" }), ctx)).toMatchObject({ label: "Zamówione u dostawcy", step: 1 });
  expect(orderState(order("1", { status: "fulfilled", aliexpress_order_id: "82", tracking_number: "LP1" }), ctx)).toMatchObject({ label: "W drodze", step: 2 });
  expect(orderState(order("1", { status: "fulfilled", aliexpress_status: "FINISH", aliexpress_order_id: "82", tracking_number: "LP1" }), ctx)).toMatchObject({ label: "Dostarczone", group: "done", step: 3 });
  const stopped = orderState(order("1", { status: "fulfillment_blocked" }), { ...ctx, job: { id: "j", store_order_id: "1", status: "manual_action", error_message: "BFF 400: shippingAddress.zipCode must use NN-NNN format for Poland", attempt_count: 1, max_attempts: 12, updated_at: "" } });
  expect(stopped).toMatchObject({ label: "Realizacja zatrzymana", group: "attention", action: "address", reason: "Zły kod pocztowy — w Polsce format NN-NNN." });
  expect(stopped.details).toContain("BFF 400");
  expect(orderState(order("1", { status: "fulfillment_unpaid", aliexpress_order_id: "82", aliexpress_status: "WAIT_BUYER_PAY" }), ctx).action).toBe("pay_supplier");
  // Wstrzymanie finansowe tuż po płatności jest normalne; alarm dopiero po 2 h.
  expect(orderState(order("1", { financial_hold: true }), ctx).group).toBe("active");
  expect(orderState(order("1", { financial_hold: true, paid_at: hours(3) }), ctx)).toMatchObject({ group: "attention", action: "stripe" });
  expect(orderState(order("1"), { ...ctx, paymentId: undefined })).toMatchObject({ label: "Brak potwierdzenia Stripe", group: "attention" });
  // Testowe nigdy nie wołają o uwagę.
  expect(orderState(order("1", { status: "fulfillment_blocked", last_email_error: "x" }), { ...ctx, test: true })).toMatchObject({ label: "Testowe", group: "done" });
  // Prefiks z marki sklepu, nie jeden stały prefiks dla każdego sklepu.
  expect(orderNumber("a1b2c3d4-0000-4000-8000-000000000001", "wedrowka")).toBe("WDR-A1B2C3D4");
  expect(orderNumber("a1b2c3d4-0000-4000-8000-000000000001", "Pianka")).toBe("PNK-A1B2C3D4");
  expect(orderNumber("a1b2c3d4-0000-4000-8000-000000000001", "Łapa")).toBe("LPA-A1B2C3D4");
  expect(orderNumber("a1b2c3d4-0000-4000-8000-000000000001")).toBe("A1B2C3D4");
  expect(supplierError("Brak towaru")).toEqual({ text: "Brak towaru" });
  expect(supplierError('BFF 500: {"x":1}')?.text).toBe("Dostawca odrzucił zamówienie.");
});

const data: OrdersData = {
  orders: [order("o1", { customer_name: "Ewa Zielińska", status: "fulfillment_reconciliation_required" }), order("o2", { customer_name: "Jan Kowal", status: "fulfilled", aliexpress_order_id: "8200", tracking_number: "LP2" }),
    order("o3", { paid_at: null, status: "checkout_expired", customer_name: "Porzucony koszyk" })],
  payments: [{ id: "pay1", store_order_id: "o1", livemode: true }, { id: "pay2", store_order_id: "o2", livemode: true }],
  products: [{ id: "p1", name: "Suszarka do obuwia", thumbnail_url: null, panel_product_id: "panel-1" }],
  stores: [{ id: "s1", fulfillment_mode: "auto", payment_mode: "live", live_url: "https://butosuch.example", brand_name: "Butosuch" }],
  jobs: [{ id: "job1", store_order_id: "o1", status: "reconciliation_required", error_message: null, attempt_count: 2, max_attempts: 12, updated_at: "" }],
};
it("leaves abandoned checkouts out and attaches job, payment, product and store", () => {
  const rows = saleOrders(data);
  expect(rows.map((o) => o.id)).toEqual(["o1", "o2"]);
  expect(rows[0]).toMatchObject({ number: "BTS-O1", paymentId: "pay1", job: { id: "job1" }, product: { panel_product_id: "panel-1" }, state: { action: "reconcile" } });
});

it("opens on orders that need attention and links a found AliExpress order", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => String(url) === "/api/commerce/orders" ? Response.json(data) : Response.json({ ok: true }));
  const opened = vi.fn();
  await act(async () => { root.render(<SalesPage onOpenProduct={opened} />); await flush(); });
  const filters = [...host.querySelectorAll(".segmented button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
  expect(filters).toEqual([["Do obsługi1", "true"], ["W realizacji1", "false"], ["Wszystkie2", "false"]]);
  expect(host.querySelectorAll(".order-list li")).toHaveLength(1);
  expect(host.querySelector(".order-detail h3")!.textContent).toBe("BTS-O1");
  expect(host.querySelector(".order-task")!.textContent).toContain("Sprawdź w AliExpress");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Wpisz numer z AliExpress")!.click(); await flush(); });
  const input = host.querySelector<HTMLInputElement>("input[name=aliExpressOrderId]")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "8000000000001"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { host.querySelector<HTMLFormElement>("form[aria-label='Numer zamówienia AliExpress']")!.requestSubmit(); await flush(); });
  const call = transport.mock.calls.find(([url]) => url === "/api/commerce/fulfillment/reconcile")!;
  expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ jobId: "job1", aliExpressOrderId: "8000000000001", operatorNote: "Zamówienie widoczne w panelu AliExpress" });
  expect(host.textContent).toContain("Zamówienie powiązane z AliExpress.");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Otwórz produkt"))!.click(); });
  expect(opened).toHaveBeenCalledWith("panel-1");
});

// Zamówienia czekające na naszą płatność u dostawcy są na górze „Sprzedaży”, najdłużej czekające pierwsze.
it("lists live orders waiting for our payment on AliExpress with the order link, amounts and waiting time", async () => {
  const data: OrdersData = {
    orders: [order("a1000000-0000-4000-8000-000000000001", { status: "fulfillment_unpaid", aliexpress_order_id: "8199", aliexpress_status: "WAIT_BUYER_PAY", product_cost_amount: 2900, shipping_cost_amount: 600, aliexpress_status_updated_at: hours(5) }),
      order("a2000000-0000-4000-8000-000000000002", { status: "fulfilled", aliexpress_order_id: "8200", aliexpress_status: "WAIT_BUYER_PAY", aliexpress_status_updated_at: hours(30) }),
      order("a3000000-0000-4000-8000-000000000003", { status: "fulfillment_unpaid", aliexpress_order_id: "8201", store_id: "s2" }),
      order("a4000000-0000-4000-8000-000000000004", { status: "refunded", aliexpress_status: "WAIT_BUYER_PAY", aliexpress_order_id: "8202" }),
      order("a5000000-0000-4000-8000-000000000005", { status: "fulfilled", aliexpress_order_id: "8203", aliexpress_status: "WAIT_SELLER_SEND_GOODS" })],
    payments: ["1", "2", "3", "4", "5"].map((n) => ({ id: `pay${n}`, store_order_id: `a${n}000000-0000-4000-8000-00000000000${n}`, livemode: true })),
    products: [{ id: "p1", name: "Kompresor", thumbnail_url: null, panel_product_id: null }],
    stores: [{ id: "s1", fulfillment_mode: "auto", payment_mode: "live", live_url: "https://przykladowo.example/", brand_name: "Przykładowo" }, { id: "s2", fulfillment_mode: "auto", payment_mode: "test", live_url: null, brand_name: null }],
    jobs: [],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(data));
  await act(async () => { root.render(<SalesPage onOpenProduct={() => {}} />); await flush(); });
  const box = host.querySelector("[aria-label='Do zapłaty na AliExpress']")!;
  expect(box.querySelector("h3")!.textContent).toBe("Do zapłaty na AliExpress · 2");
  const items = [...box.querySelectorAll("li")].map((li) => li.textContent!.replace(/\s/g, " "));
  // Testowe (sklep testowy), zwrócone i już opłacone u dostawcy nie wiszą na liście.
  expect(items[0]).toContain("AliExpress 8200");expect(items[0]).toContain("Czeka 30 h");
  expect(items[1]).toContain("AliExpress 8199");expect(items[1]).toContain("klient zapłacił 139,99 zł · koszt u dostawcy ok. 35,00 zł");expect(items[1]).toContain("Czeka 5 h");
  expect(box.querySelector<HTMLAnchorElement>("a")!.href).toContain("orderId=8200");
});

// Zakupy próbne ze sklepu testowego nie są sprzedażą — lista i liczby pokazują tylko prawdziwe zamówienia.
it("hides test-mode orders from the list", async () => {
  const data: OrdersData = {
    orders: [order("b1000000-0000-4000-8000-000000000001", { status: "fulfilled", customer_name: "Jan Kowal" }), order("b2000000-0000-4000-8000-000000000002", { status: "payment_succeeded", customer_name: "Odbiór Testowy", store_id: "s2" })],
    payments: [{ id: "pay1", store_order_id: "b1000000-0000-4000-8000-000000000001", livemode: true }, { id: "pay2", store_order_id: "b2000000-0000-4000-8000-000000000002", livemode: false }],
    products: [], stores: [{ id: "s1", fulfillment_mode: "auto", payment_mode: "live", live_url: null, brand_name: "Przykładowo" }, { id: "s2", fulfillment_mode: "auto", payment_mode: "test", live_url: null, brand_name: null }], jobs: [],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(data));
  await act(async () => { root.render(<SalesPage onOpenProduct={() => {}} />); await flush(); });
  const list = host.querySelector("[aria-label='Lista zamówień']")!.textContent!;
  expect(list).toContain("Jan Kowal");
  expect(list).not.toContain("Odbiór Testowy");
});

it("warns that the payment agent lost its AliExpress login even when nothing waits for payment", async () => {
  const last = { state: "done", outcome: "login_required", error: null, created_at: hours(1), finished_at: hours(1), orders: 0 };
  const data: OrdersData = { orders: [], payments: [], products: [], stores: [], jobs: [], supplier_pay: { enabled: true, last, next_attempt_at: hours(-2), manual_order_ids: [] } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(data));
  await act(async () => { root.render(<SalesPage onOpenProduct={() => {}} />); await flush(); });
  const note = host.querySelector("[role='alert']")!;
  expect(note.textContent).toContain("AliExpress wymaga zalogowania");
  expect(note.textContent).not.toContain("środowisk");
  expect(note.querySelector("a[href='#/login/aliexpress']")?.textContent).toBe("Zaloguj");
  // Udane sprawdzenie logowania niczego nie pokazuje.
  data.supplier_pay!.last = { ...last, outcome: "done" };
  await act(async () => { root.unmount(); root = createRoot(host); root.render(<SalesPage onOpenProduct={() => {}} />); await flush(); });
  expect(host.querySelector("[role='alert']")).toBeNull();
});

// Spór i zwrot ze Stripe: termin odpowiedzi i link do sporu, częściowy zwrot widoczny przy płatności, link #/sales/<id>.
it("shows a dispute with its Stripe deadline and link, keeps a partial refund visible and opens the order linked from „Wymaga uwagi”", async () => {
  const due = Math.floor(Date.now() / 1000) + 5 * 86400, dispute = { id: "du_1", status: "needs_response", amount: 13999, currency: "pln", dueBy: due, reason: "fraudulent" };
  const ctx = { paymentId: "pay", test: false, manualStore: false };
  expect(orderState(order("1", { status: "disputed" }), { ...ctx, payment: { id: "pay", store_order_id: "1", livemode: true, status: "disputed", dispute } }))
    .toMatchObject({ label: "Spór o płatność", group: "attention", action: "dispute", reason: expect.stringContaining("Odpowiedz w Stripe do") });
  expect(orderState(order("1", { status: "disputed" }), { ...ctx, payment: { id: "pay", store_order_id: "1", livemode: true, dispute: { ...dispute, status: "under_review" } } }))
    .toMatchObject({ label: "Spór w rozpatrzeniu", group: "active" });
  expect(orderState(order("1", { status: "chargeback" }), ctx)).toMatchObject({ label: "Spór przegrany", group: "done", tone: "bad" });
  const data: OrdersData = {
    orders: [order("d1", { status: "disputed", financial_hold: true }), order("r1", { status: "fulfilled", aliexpress_order_id: "8300", customer_name: "Jan Kowal" })],
    payments: [{ id: "pay1", store_order_id: "d1", livemode: true, status: "disputed", refunded: 0, dispute }, { id: "pay2", store_order_id: "r1", livemode: true, status: "partially_refunded", refunded: 3000, dispute: null }],
    products: [], stores: [{ id: "s1", fulfillment_mode: "auto", payment_mode: "live", live_url: null, brand_name: "Butosuch" }], jobs: [],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(data));
  await act(async () => { root.render(<SalesPage onOpenProduct={() => {}} />); await flush(); });
  expect(host.querySelector(".order-detail h3")!.textContent).toBe("BTS-D1");
  const task = host.querySelector(".order-task")!;
  expect(task.textContent).toContain("Spór o płatność");
  expect(task.querySelector<HTMLAnchorElement>("a")!.href).toBe("https://dashboard.stripe.com/disputes/du_1");
  // Link z „Wymaga uwagi” otwiera zamówienie spoza „Do obsługi”.
  await act(async () => { root.unmount(); root = createRoot(host); root.render(<SalesPage orderId="r1" onOpenProduct={() => {}} />); await flush(); });
  expect(host.querySelector(".order-detail h3")!.textContent).toBe("BTS-R1");
  expect(host.querySelector(".segmented [aria-pressed='true']")!.textContent).toContain("Wszystkie");
  expect(host.querySelector(".order-detail")!.textContent!.replace(/\s/g, " ")).toContain("Częściowy zwrot 30,00 zł");
});

// Wspólny koszyk: zamówienie kilku kolorów pokazuje pozycje na liście, w szczegółach i w „Do zapłaty na AliExpress”.
it("shows shared-cart lines (colour and quantity) in the list, details and supplier payment list", async () => {
  const items = [{ variant_sku_id: "11", variant_name: "Różowy", variant_label: "Kolor", quantity: 2 }, { variant_sku_id: "12", variant_name: "Złocisty", variant_label: "Kolor", quantity: 1 }];
  const cart: OrdersData = {
    orders: [order("b1000000-0000-4000-8000-000000000001", { quantity: 3, total_amount: 188997, items, status: "fulfillment_unpaid", aliexpress_order_id: "8300", aliexpress_status: "WAIT_BUYER_PAY", aliexpress_status_updated_at: hours(2) }),
      order("b2000000-0000-4000-8000-000000000002", { quantity: 2, variant_label: "Kolor", variant_name: "Różowy", status: "fulfilled", aliexpress_order_id: "8301" })],
    payments: [{ id: "payA", store_order_id: "b1000000-0000-4000-8000-000000000001", livemode: true }, { id: "payB", store_order_id: "b2000000-0000-4000-8000-000000000002", livemode: true }],
    products: [{ id: "p1", name: "Szlafrok", thumbnail_url: null, panel_product_id: null }],
    stores: [{ id: "s1", fulfillment_mode: "auto", payment_mode: "live", live_url: "https://aksamitka.example/", brand_name: "aksamitka" }],
    jobs: [],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => String(url) === "/api/commerce/orders" ? Response.json(cart) : Response.json({ ok: true }));
  await act(async () => { root.render(<SalesPage onOpenProduct={vi.fn()} />); await flush(); });
  expect(host.querySelector(".pay-supplier")!.textContent).toContain("Szlafrok (2× Różowy, 1× Złocisty)");
  await act(async () => { [...host.querySelectorAll<HTMLButtonElement>(".segmented button")].find((b) => b.textContent?.startsWith("Wszystkie"))!.click(); });
  const list = [...host.querySelectorAll(".order-list li")].map((li) => li.textContent);
  expect(list[0]).toContain("2× Różowy, 1× Złocisty");expect(list[1]).toContain("Kolor: Różowy × 2");
  await act(async () => { host.querySelector<HTMLButtonElement>(".order-list li button")!.click(); });
  const product = [...host.querySelectorAll(".order-detail dt")].find((dt) => dt.textContent === "Produkt")!.nextElementSibling!.textContent;
  expect(product).toContain("2× Kolor: Różowy");expect(product).toContain("1× Kolor: Złocisty");expect(product).toContain("Razem 3 szt.");
});
