// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AttentionPage } from "./components/attention";
import type { AttentionData, AttentionItem } from "./lib/commerce";

// „Wymaga uwagi”: lista spraw z serwera, „Załatwione” tylko przy sprawach, które same nie znikną, stan alertów mailowych.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
const dispute: AttentionItem = { key: "dispute:du_1", kind: "dispute", severity: "urgent", stage: 1, title: "Spór o płatność — odpowiedz do 4 lis, 00:59",
  text: "BTS-D1 (Suszarka): klient zakwestionował 139,99 zł. Bez odpowiedzi w Stripe do terminu spór przepada.", since: "2026-10-28T10:00:00Z", deadline: "2026-11-03T23:59:59Z",
  orderId: "d1", panel: "#/sales/d1", link: { href: "https://dashboard.stripe.com/disputes/du_1", label: "Odpowiedz w Stripe" }, dismissible: false };
const refund: AttentionItem = { key: "refund:r1", kind: "refund", severity: "urgent", stage: 3, title: "Zwrot po zapłacie dostawcy", text: "BTS-R1: klient dostał zwrot całości.",
  since: "2026-10-28T09:00:00Z", orderId: "r1", panel: "#/sales/r1", link: { href: "https://www.aliexpress.com/p/order/detail.html?orderId=8200", label: "AliExpress 8200" }, dismissible: true };
const worker: AttentionItem = { key: "worker:supplier", kind: "worker", severity: "warning", stage: 1, title: "Automat sprzedaży: nie działa krok „statusy z AliExpress”",
  text: "5 błędów z rzędu. Ostatni: BFF 502", since: "2026-10-28T08:00:00Z", panel: "#/attention", dismissible: false };

it("lists urgent items first with deadline, panel and Stripe links, and dismisses only what will not resolve itself", async () => {
  let data: AttentionData = { supplierUnpaid: 0, items: [dispute, refund, worker], count: 3, urgent: 2, alerts: { recipient: "alerty@example.com", last: { kind: "immediate", status: "sent", error: null, created_at: "2026-10-28T10:01:00Z", sent_at: "2026-10-28T10:01:00Z" } } };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (String(url) === "/api/commerce/attention/dismiss") { data = { ...data, items: [dispute, worker], count: 2, urgent: 1 }; return Response.json({ ok: true }); }
    return Response.json(data);
  });
  const changed = vi.fn();
  await act(async () => { root.render(<AttentionPage onChanged={changed} />); await flush(); });
  const notes = [...host.querySelectorAll(".attention-list li .status-note")];
  expect(notes.map((n) => [n.getAttribute("data-tone"), n.querySelector(".status-note-title")!.textContent])).toEqual([
    ["error", "Spór o płatność — odpowiedz do 4 lis, 00:59"], ["error", "Zwrot po zapłacie dostawcy"], ["warning", "Automat sprzedaży: nie działa krok „statusy z AliExpress”"]]);
  expect(notes[0].textContent).toContain("termin");
  expect([...notes[0].querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")])).toEqual([["Otwórz", "#/sales/d1"], ["Odpowiedz w Stripe", "https://dashboard.stripe.com/disputes/du_1"]]);
  // Spór i błąd automatu znikną same — bez „Załatwione”; zwrot po zapłacie dostawcy to decyzja człowieka.
  expect([...host.querySelectorAll("button")].filter((b) => b.textContent === "Załatwione")).toHaveLength(1);
  expect(notes[2].querySelector("a")).toBeNull();
  expect(host.textContent).toContain("Alerty mailowe: alerty@example.com — pilne od razu, reszta rano.");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Załatwione")!.click(); await flush(); });
  const call = transport.mock.calls.find(([url]) => url === "/api/commerce/attention/dismiss")!;
  expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ key: "refund:r1" });
  expect(host.querySelectorAll(".attention-list li")).toHaveLength(2);
  expect(host.textContent).toContain("Oznaczone jako załatwione.");
  expect(changed).toHaveBeenCalled();
});

it("says when nothing needs attention, when mail alerts are off, and sends a test alert", async () => {
  const data: AttentionData = { supplierUnpaid: 0, items: [], count: 0, urgent: 0, alerts: { recipient: null, last: null } };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json(data));
  await act(async () => { root.render(<AttentionPage />); await flush(); });
  expect(host.textContent).toContain("Nic nie wymaga uwagi.");
  expect(host.textContent).toContain("Alerty mailowe są wyłączone — brak adresu w OPERATOR_ALERT_EMAIL.");
  data.alerts = { recipient: "alerty@example.com", last: { kind: "digest", status: "failed", error: "Resend 403: validation_error", created_at: "2026-10-28T07:00:00Z", sent_at: null } };
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => Response.json(String(url) === "/api/commerce/attention/test" ? { ok: true, to: "alerty@example.com" } : data));
  await act(async () => { root.unmount(); root = createRoot(host); root.render(<AttentionPage />); await flush(); });
  expect(host.textContent).toContain("Ostatnia wysyłka nie wyszła: Resend 403: validation_error.");
  await act(async () => { [...host.querySelectorAll("button")].find((b) => b.textContent === "Wyślij próbny")!.click(); await flush(); });
  expect(transport.mock.calls.some(([url, init]) => url === "/api/commerce/attention/test" && (init as RequestInit).method === "POST")).toBe(true);
  expect(host.textContent).toContain("Próbny alert wysłany na alerty@example.com.");
});
