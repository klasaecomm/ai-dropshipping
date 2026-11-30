// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { ProductCard } from "./components/common";

// „Usuń produkt” z powodem i „Przywróć” z listy „Usunięte”.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const product: any = { id: "p1", name: "Rękawica do sierści", brand_name: "Src", landing_page: "https://shop.example/p", share_url: "", family: "", created_at: "", stages: [] };
const button = (label: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
const click = async (label: string) => { await act(async () => { button(label).click(); for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 0)); }); };
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

it("usuwa produkt z wybranym powodem i uzasadnieniem", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ id: "p1", deleted: true }));
  const changed = vi.fn();
  await act(async () => root.render(<ProductCard product={product} onOpen={() => {}} onChanged={changed} />));
  await click("Usuń");
  expect(container.textContent).toContain("Usunąć „Rękawica do sierści”?");
  await click("Za niska marża");
  const text = container.querySelector("textarea")!;
  await act(async () => { const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!; set.call(text, "Dostawca za drogi"); text.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Usuń produkt");
  const [url, init] = transport.mock.calls[0] as any;
  expect(url).toBe("/api/products/p1/delete");
  expect(JSON.parse(init.body)).toEqual({ reason: "Za niska marża. Dostawca za drogi" });
  expect(changed).toHaveBeenCalledOnce();
});

it("trwa praca nad produktem: mówi, co trwa, i usuwa po „Zatrzymaj pracę i usuń”", async () => {
  const busy = "Trwa praca nad tym produktem (Kopie reklam). Usunięcie ją zatrzyma.";
  const transport = vi.spyOn(globalThis, "fetch")
    .mockImplementationOnce(async () => Response.json({ error: busy }, { status: 409 }))
    .mockImplementationOnce(async () => Response.json({ id: "p1", deleted: true }));
  const changed = vi.fn();
  await act(async () => root.render(<ProductCard product={product} onOpen={() => {}} onChanged={changed} />));
  await click("Usuń");
  await click("Usuń produkt");
  expect(container.textContent).toContain(busy);expect(container.textContent).not.toContain("Wystąpił problem");
  expect(changed).not.toHaveBeenCalled();
  await click("Zatrzymaj pracę i usuń");
  expect(JSON.parse((transport.mock.calls[1] as any)[1].body)).toEqual({ reason: "", stop: true });
  expect(changed).toHaveBeenCalledOnce();
});

it("usunięty produkt pokazuje powód i daje się przywrócić", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ id: "p1", deleted: false }));
  const changed = vi.fn();
  await act(async () => root.render(<ProductCard product={{ ...product, deleted_at: "2026-10-06T16:00:00Z", delete_reason: "Duplikat innego produktu" }} onOpen={() => {}} onChanged={changed} />));
  expect(container.textContent).toContain("Usunięty 6.10.2026 — powód: Duplikat innego produktu");
  expect(button("Usuń")).toBeUndefined();
  await click("Przywróć");
  expect(String(transport.mock.calls[0][0])).toBe("/api/products/p1/restore");
  expect(changed).toHaveBeenCalledOnce();
});

// Ptaszek przy produkcie gotowym do wystawienia na kampanię.
it("ptaszek „Gotowy do kampanii” zapisuje oznaczenie i drugi klik je zdejmuje", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ campaign_ready_at: null }));
  const changed = vi.fn();
  await act(async () => root.render(<ProductCard product={product} onOpen={() => {}} onChanged={changed} />));
  await click("Do kampanii");
  expect(transport.mock.calls[0][0]).toBe("/api/products/p1/campaign-ready");
  expect(JSON.parse((transport.mock.calls[0][1] as any).body)).toEqual({ value: true });
  await act(async () => root.render(<ProductCard product={{ ...product, campaign_ready_at: "2026-10-21T10:00:00Z" }} onOpen={() => {}} onChanged={changed} />));
  expect(button("Wybrany do kampanii").getAttribute("aria-pressed")).toBe("true");
  await click("Wybrany do kampanii");
  expect(JSON.parse((transport.mock.calls[1][1] as any).body)).toEqual({ value: false });
  expect(changed).toHaveBeenCalledTimes(2);
});

