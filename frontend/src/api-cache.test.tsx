// @vitest-environment happy-dom
// Wydajność: odczyt bez zmian (304) oddaje ten sam obiekt i niczego nie parsuje, ekran po powrocie ma ostatnie dane,
// a odpytywanie nie nakłada zapytań i stoi, gdy karta przeglądarki jest w tle.
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { api, DATA_CHANGED, forgetResponses, peek, prefetch, thumbUrl } from "./lib/api";
import { usePolling } from "./lib/poll";
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { forgetResponses(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("odczyt bez zmian: If-None-Match, 304 i ten sam obiekt; zapis nie korzysta z pamięci", async () => {
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => (init?.headers as any)?.["If-None-Match"] === 'W/"1"'
    ? new Response(null, { status: 304 })
    : Response.json({ products: [1] }, { headers: { etag: 'W/"1"' } }));
  vi.stubGlobal("fetch", fetch);
  expect(peek("/api/products")).toBeUndefined();
  const first = await api("/api/products");
  const second = await api("/api/products");
  expect(second).toBe(first);
  expect(peek("/api/products")).toBe(first);
  expect((fetch.mock.calls[1][1]?.headers as any)["If-None-Match"]).toBe('W/"1"');
  await api("/api/products/p1/pin", { value: true });
  expect((fetch.mock.calls[2][1]?.headers as any)["If-None-Match"]).toBeUndefined();
  forgetResponses();
  expect(peek("/api/products")).toBeUndefined();
});

it("odczyt zaczęty zawczasu przejmuje pierwsze api() tej ścieżki", async () => {
  const fetch = vi.fn(async () => Response.json({ products: [] }));
  vi.stubGlobal("fetch", fetch);
  prefetch("/api/products");
  await api("/api/products");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("miniatura tylko dla plików produktu", () => {
  expect(thumbUrl("/api/assets/d1000005-0000-4000-8000-000000000005", 96)).toBe("/api/assets/d1000005-0000-4000-8000-000000000005?w=96");
  expect(thumbUrl("https://ae01.alicdn.com/x.jpg", 96)).toBe("https://ae01.alicdn.com/x.jpg");
});

it("odpytywanie: bez nakładania, w karcie w tle stoi, po powrocie czyta od razu", async () => {
  vi.useFakeTimers();
  let release: () => void = () => {};
  const load = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  function Screen() { usePolling(load, 1000); return null; }
  const host = document.createElement("div"); const root = createRoot(host);
  await act(async () => { root.render(<Screen />); });
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => { release(); await vi.advanceTimersByTimeAsync(1000); });
  expect(load).toHaveBeenCalledTimes(2);
  release();
  Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
  expect(load).toHaveBeenCalledTimes(2);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
  await act(async () => { document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); });
  expect(load).toHaveBeenCalledTimes(3);
  await act(async () => root.unmount());
});

// Po „Zbuduj sklep” lista po lewej jeszcze przez pół minuty pokazywała „Następny krok: Nasz sklep”.
it("zapis w panelu od razu odświeża odpytywane ekrany; odczyty POST-em nie; seria zapisów nie robi ciągłego odpytywania", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  const heard = vi.fn();
  window.addEventListener(DATA_CHANGED, heard);
  await api("/api/store-builder", { action: "list", product_id: "p1" });
  await api("/api/store-builder", { action: "launch_status", build_id: "b1" });
  await api("/api/products");
  expect(heard).not.toHaveBeenCalled();
  await api("/api/store-builder", { action: "launch", product_id: "p1" });
  expect(heard).toHaveBeenCalledTimes(1);
  window.removeEventListener(DATA_CHANGED, heard);

  vi.useFakeTimers();
  let release: () => void = () => {};
  const load = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  function List() { usePolling(load, 30000); return null; }
  const host = document.createElement("div"); const root = createRoot(host);
  await act(async () => { root.render(<List />); });
  expect(load).toHaveBeenCalledTimes(1);
  // Zapis w trakcie odczytu: po nim od razu jeszcze jeden (tamten mógł zacząć się przed zapisem).
  await act(async () => { window.dispatchEvent(new Event(DATA_CHANGED)); await vi.advanceTimersByTimeAsync(0); });
  expect(load).toHaveBeenCalledTimes(1);
  await act(async () => { release(); await vi.advanceTimersByTimeAsync(0); });
  expect(load).toHaveBeenCalledTimes(2);
  // Kolejny zapis tuż potem: odczyt najwyżej co 2 s, nie co zapis.
  await act(async () => { release(); await vi.advanceTimersByTimeAsync(0); window.dispatchEvent(new Event(DATA_CHANGED)); window.dispatchEvent(new Event(DATA_CHANGED)); await vi.advanceTimersByTimeAsync(500); });
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
  expect(load).toHaveBeenCalledTimes(3);
  release();
  await act(async () => root.unmount());
});
