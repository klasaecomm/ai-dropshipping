// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { VariantsPanel } from "./components/aliexpress-variants";

// Warianty w jednym miejscu zamiast dwóch osobnych wyborów: główny wariant to jedna lista, a warianty w sklepie — kafelki z „W sklepie”; zestawy i części poza sklepem z powodem.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement; let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); };
const row = (sku_id: string, label: string, extra: Record<string, unknown> = {}) => ({ sku_id, label, image_url: `https://ae01.alicdn.com/${sku_id}.jpg`, price: 11.18, currency: "USD", stock: 10,
  main: false, suggested: true, selectable: true, reason: null, ...extra });
const view = { source: "suggested", chosen: ["1", "2", "3"], colors: [{ sku_id: "1", image_asset_id: "img-1" }],
  variants: [row("1", "Silver", { main: true }), row("2", "Black"), row("3", "Grey"),
    row("4", "Silver Set", { suggested: false, reason: "Inna cena — zwykle inny model albo zestaw", price: 19.9 }),
    row("5", "Pink", { suggested: false, selectable: false, reason: "Niedostępny na AliExpress", stock: 0 })] };

it("główny wariant i warianty w sklepie w jednej sekcji; zapis listy sklepu i zmiana głównego idą osobno", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => Response.json(init?.method === "PUT" ? { ...view, chosen: JSON.parse(String(init.body)).sku_ids, source: "operator" } : view));
  const picked = vi.fn();
  await act(async () => { root.render(<VariantsPanel productId="p1" product={{ assets: [] }} currentSku="1" busy={false} onPick={picked} />); await settle(); });
  const panel = container.querySelector<HTMLDetailsElement>(".variant-panel")!;
  // Zwinięte z podsumowaniem: główny i ile wariantów kupujący widzi w sklepie.
  expect(panel.open).toBe(false);
  expect(panel.querySelector("summary")?.textContent).toBe("Warianty5główny: Silver · w sklepie 3 z 5 (propozycja)");
  // W siatce główny (zawsze w sklepie) i proponowane; zestaw i niedostępny zwinięte z powodem.
  const grid = panel.querySelector(".fold-body > .variant-grid")!;
  expect([...grid.querySelectorAll(".variant-card strong")].map(x => x.textContent)).toEqual(["Silver", "Black", "Grey"]);
  expect(grid.querySelector(".variant-card")?.textContent).toContain("Główny · w sklepie");
  expect(grid.querySelector('.variant-card img')?.getAttribute("src")).toContain("/api/assets/img-1");
  const rest = panel.querySelector(".variant-rest")!;
  expect(rest.textContent).toContain("Inna cena — zwykle inny model albo zestaw");
  expect(rest.textContent).toContain("Niedostępny na AliExpress");
  expect(rest.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
  // Świadome dołączenie zestawu i wyłączenie „Grey” — zapis listy sklepu, bez zmiany głównego.
  await act(async () => { rest.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click(); });
  expect(rest.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked).toBe(true);
  await act(async () => { [...grid.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')][1].click(); });
  const save = [...panel.querySelectorAll("button")].find(b => b.textContent?.includes("Zapisz warianty w sklepie (3)"))!;
  await act(async () => { save.click(); await settle(); });
  const put = transport.mock.calls.find(([, init]) => init?.method === "PUT")!;
  expect(put[0]).toBe("/api/products/p1/colors");
  expect(JSON.parse(String(put[1]!.body))).toEqual({ sku_ids: ["1", "2", "4"] });
  expect(picked).not.toHaveBeenCalled();
  // Główny wariant: lista z ceną; niedostępny jest wyłączony.
  const options = [...panel.querySelectorAll<HTMLButtonElement>('.variant-main-row [role="menuitemradio"]')];
  expect(options.find(o => o.textContent?.startsWith("Pink"))!.disabled).toBe(true);
  await act(async () => { options.find(o => o.textContent?.startsWith("Black"))!.click(); });
  expect(picked).toHaveBeenCalledWith("2", "Black");
});
