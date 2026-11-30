// @vitest-environment happy-dom
// Sklep czekający na decyzję pokazuje ją tak jak przy cenie czy domenie, a zmiana z innej karty jest widoczna od razu. Sklep czekający na wysyłkę pokazuje wybór w panelu sklepu, a zatwierdzenie od razu
// odświeża stan sprzedaży.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { StoreSalePanel } from "./components/store-launch-panel";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

it("sklep czekający na wysyłkę: wybór w panelu sklepu, zatwierdzenie wysyła usługę i od razu czyta stan sprzedaży", async () => {
  const options = [{ serviceName: "CAINIAO_STANDARD", freightAmount: 0, freightCurrency: "USD", estimatedDeliveryTime: "12-20day" }, { serviceName: "AE_EXPRESS", freightAmount: 9.5, freightCurrency: "USD", estimatedDeliveryTime: "5-8day" }];
  let waiting = true;
  const sale = () => ({ launch: { state: "ready", domain: "grillmistrz.example", contact_email: "kontakt@grillmistrz.example" }, quotes: [], merchant: { name: "Example Sp. z o.o." }, merchant_missing: [], sale_stage: "setup", design: { ready: true },
    status: "queued", operator_wait: waiting ? "shipping" : null, wait_text: waiting ? "Wysyłka czeka na Twój wybór: w zakładce AliExpress wybierz opcję przesyłki (płatna jest szybsza od darmowej) i kliknij „Zatwierdź wysyłkę”." : null,
    offer: null, purchase: null, receipt: null, review: null, can_publish: false, live_url: null });
  const call = vi.fn(async (body: Record<string, unknown>) => { if (body.action !== "launch_status") throw Error("nieoczekiwane " + body.action); return sale(); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === "/api/products/p1/supplier/view") return Response.json({ product: { ready: true, product_id: "1", sku_id: "11", shipping_service: "AE_EXPRESS", shipping_all: options, shipping_choice_needed: waiting, costs_pln: { currency: "PLN", rates: { PLN: 1, USD: 4 } } } });
    if (url === "/api/products/p1/supplier/shipping") { waiting = false; return Response.json({ shipping_service: JSON.parse(String(init?.body)).service }); }
    throw Error("nieoczekiwany adres " + url);
  });
  const node = document.createElement("div"); document.body.append(node); const root = createRoot(node);
  try {
    await act(async () => { root.render(<StoreSalePanel call={call} buildId="b1" productId="p1" onPublish={async () => false} />); await flush(); });
    expect(node.textContent).toContain("Wybierz wysyłkę — płatna jest szybsza od darmowej");
    const radios = node.querySelectorAll<HTMLInputElement>("input[type=radio]"); expect(radios.length).toBe(2);
    await act(async () => { radios[0].click(); });
    const reads = call.mock.calls.length;
    const button = [...node.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Zatwierdź wysyłkę")!;
    await act(async () => { button.click(); await flush(); });
    const request = fetch.mock.calls.find(([url]) => String(url) === "/api/products/p1/supplier/shipping")!;
    expect(JSON.parse(String(request[1]?.body))).toEqual({ service: "CAINIAO_STANDARD" });
    // Zapis odświeża stan sprzedaży od razu (DATA_CHANGED), a karta oczekiwania znika.
    expect(call.mock.calls.length).toBeGreaterThan(reads);
    expect(node.textContent).not.toContain("Wybierz wysyłkę");
    expect(node.textContent).not.toContain("Wysyłka czeka na Twój wybór");
  } finally { await act(async () => root.unmount()); node.remove(); vi.restoreAllMocks(); }
});
