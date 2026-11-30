// @vitest-environment happy-dom
// Sklep a obecna oferta AliExpress:
// panel sklepu mówi, co się zmieniło, i ma jedną akcję „Dostosuj sklep do nowej oferty”; lista produktów — „dostosuj do nowej oferty”.
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { StoreSalePanel } from "./components/store-launch-panel";
import { trackOf } from "./lib/pipeline";
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const items = [{ kind: "offer", severity: "critical", text: "Sklep sprzedaje i zamawia aukcję 1005090000000007, a dostawcą jest teraz aukcja 1005090000000012." },
  { kind: "delivery", severity: "warning", text: "Strona obiecuje dostawę do 18 dni, a obecna oferta dowozi w 9–19 dni." }];
const sale = (drift: any) => ({ launch: { state: "ready", domain: "niedziela.example" }, quotes: [], merchant: { name: "K" }, merchant_missing: [], sale_stage: "sale", design: { ready: true },
  status: "ready", operator_wait: null, wait_text: null, system_wait: null, offer: null, purchase: null, receipt: null,
  review: { passed: true, checks: [] }, can_publish: false, live_url: "https://niedziela.example/", supplier_drift: drift });

it("panel informuje o automatycznej aktualizacji bez przycisku i bez wysyłania zlecenia przy odczycie", async () => {
  const call = vi.fn(async (_body: any) => sale({ items, critical: true, adapting: false, can_adapt: true, sync_problem: null }));
  await act(async () => { root.render(<StoreSalePanel call={call} buildId="b1" productId="p1" onPublish={async () => true} />); await flush(); });
  expect(host.textContent).toContain("Automatyczna aktualizacja oferty AliExpress");
  expect(host.textContent).toContain("Nie musisz niczego potwierdzać");
  expect(host.textContent).toContain("kasa sklepu nie przyjmuje zamówień");
  expect([...host.querySelectorAll("button")].some(b => b.textContent?.includes("Dostosuj sklep"))).toBe(false);
  expect(call.mock.calls.every(([b]:any) => b.action === 'launch_status')).toBe(true);
});
it("nieudana automatyczna aktualizacja ma prawdziwy powód, a nie przycisk kolejnej próby",async()=>{
 const call=vi.fn(async()=>sale({items,critical:true,adapting:false,sync_problem:'Najpierw zaakceptuj ofertę w zakładce AliExpress.'}));
 await act(async()=>{root.render(<StoreSalePanel call={call} buildId="b1" productId="p1" onPublish={async()=>true}/>);await flush();});
 expect(host.textContent).toContain('Aktualizacja oferty wymaga uwagi');
 expect(host.textContent).toContain('Najpierw zaakceptuj ofertę');
});

it("lista produktów: gotowy sklep ze starą aukcją to krok dla Ciebie, nie „gotowy”", () => {
  const product = { id: "p1", name: "szlafrok", stages: [], store_ready: true, store_status: "ready", store_offer_drift: true } as any;
  expect(trackOf(product).find(b => b.key === "page")).toMatchObject({ state: "running", note: "automatyczna aktualizacja oferty AliExpress" });
  expect(trackOf({ ...product, store_offer_drift: false }).find(b => b.key === "page")).toMatchObject({ state: "done" });
});
