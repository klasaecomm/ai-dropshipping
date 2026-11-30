// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ProductWorkspace } from "./components/visual-product-workspace";
import { shortLabels } from "./components/product-colors";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Kolory produktu: wybór koloru albo mixu przy generowaniu „Własnych” idzie w zleceniu jako variant.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const product = { id: "p1", name: "Fajka", brand_name: "Src", landing_page: "https://shop.example/p" };
const stages = [
  { key: "supplier", status: "completed", session_id: "sup1", result: { selected_product: { ready: true } } },
  { key: "research", status: "completed", session_id: "r1", result: { documents: {} } },
  { key: "brand", status: "completed", session_id: "b1", result: { brand_flow: "research_v2", name: "Parka", approval: { status: "approved" } } },
];
const own = { concepts: [], creatives: [], rules: [], angles: [], facts: null, assets: [], series: [], kpi: null, kpi_defaults: { max_cpa: null, min_roas: null, min_zakupy: 5, min_dni: 3, waluta: "PLN", zapas: 5 }, photos: [], wyniki: [] };
const color = (sku_id: string, label: string, main = false) => ({ sku_id, label, image_url: `https://ae.example/${sku_id}.jpg`, image_asset_id: null, price: 9.63, currency: "PLN", main });
const colors = { variants: [], chosen: ["1", "2", "3"], source: "suggested", colors: [color("1", "Red", true), color("2", "Blue"), color("3", "Pink")] };
async function mount() {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async input => {
    const url = String(input);
    if (url.endsWith("/api/products/p1/own")) return Response.json(own);
    if (url.endsWith("/api/products/p1/colors")) return Response.json(colors);
    if (url.includes("/start")) return Response.json({ id: "new", created: true });
    return Response.json({ product, stages, sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="own" onBack={() => {}} />); for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
  return transport;
}
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
const button = (label: string) => [...container.querySelectorAll("button")].find(item => item.textContent?.trim().startsWith(label))!;
const click = async (el: HTMLElement) => { await act(async () => { el.click(); await settle(); }); };
const starts = (transport: any) => transport.mock.calls.filter(([url, init]: any) => init?.method === "POST" && String(url).endsWith("/stages/own/start")).map(([, init]: any) => JSON.parse(init.body));
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("kolor główny nie zmienia zlecenia, inny kolor i mix idą jako variant, a film bierze jeden kolor", async () => {
  const transport = await mount();
  // Kolor to jeden przycisk z listą w zwiniętych „Ustawieniach”; podsumowanie mówi, co zmieniono.
  const picker = container.querySelector('[aria-label="Wariant produktu na kreacji"]')!;
  expect(picker.closest(".own-settings-more")).not.toBeNull();
  expect(picker.querySelector("summary")?.textContent).toBe("Wariant: Red");
  expect(container.querySelector(".own-settings-more summary small")?.textContent).toBe("domyślne");
  await click(button("Generuj 3 kreacje"));
  await click(button("Blue"));
  expect(picker.querySelector("summary")?.textContent).toBe("Wariant: Blue");
  expect(container.querySelector(".own-settings-more summary small")?.textContent).toBe("inny wariant");
  await click(button("Generuj 3 kreacje"));
  await click(button("Mix wariantów na jednej kreacji"));
  await click(button("Pink"));
  expect(picker.querySelector("summary")?.textContent).toBe("Warianty: Blue, Red, Pink");
  await click(button("Generuj 3 kreacje"));
  const sent = starts(transport);
  expect(sent.map((b: any) => b.variant)).toEqual([undefined, { sku_ids: ["2"] }, { sku_ids: ["2", "1", "3"] }]);
  expect(sent[2].own).toMatchObject({ job: "concepts", source: "research" });
  // Film pokazuje jeden kolor: mix wraca do pierwszego wybranego.
  await act(async () => { container.querySelector<HTMLInputElement>('input[value="film"]')!.click(); await settle(); });
  expect(container.textContent).toContain("Film pokazuje jeden wariant.");
  await click(button("Generuj film"));
  expect(starts(transport).at(-1)).toMatchObject({ own: { job: "film" }, variant: { sku_ids: ["2"] } });
});

it("etykiety kolorów bez części wspólnej dla wszystkich wariantów", () => {
  expect(shortLabels(["Red / China Mainland", "Blue / China Mainland"])).toEqual(["Red", "Blue"]);
  expect(shortLabels(["type a / One Size", "type a / One Size"])).toEqual(["type a / One Size", "type a / One Size"]);
  expect(shortLabels(["Pink"])).toEqual(["Pink"]);
});
