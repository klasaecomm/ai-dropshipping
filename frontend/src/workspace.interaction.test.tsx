// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductCatalogue, Login } from "./App";
import { SearchPage } from "./components/search";
import { ProductWorkspace } from "./components/product-workspace";
import { ProductImage } from "./components/common";
import { AssetGallery } from "./components/results";
import type { Product } from "./lib/types";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const product: Product = {
  id: "p1",
  name: "Kompresor do opon",
  family: "Motoryzacja",
  problem: "Dopompowanie opon w podróży",
  reason: "Praktyczny produkt",
  risks: "Sprawdź parametry",
  next_check: "Dostawa do Polski",
  landing_page: "https://shop.example/product",
  share_url: "https://gethookd.example/ad",
  brand_name: "Marka źródłowa",
  created_at: "2026-09-29T18:00:00Z",
};
const respond = (data: unknown, status = 200) =>
  Promise.resolve(
    new Response(JSON.stringify(data), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );
const flush = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};
async function render(node: React.ReactNode) {
  await act(async () => root.render(node));
  await flush();
}
function button(label: string) {
  const result = Array.from(container.querySelectorAll("button")).find((item) =>
    item.textContent?.includes(label),
  );
  expect(result, `button ${label}`).toBeTruthy();
  return result!;
}
async function click(element: HTMLElement) {
  await act(async () => element.click());
  await flush();
}
function setInput(element: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}
beforeEach(() => {
  (window as any).happyDOM?.settings && ((window as any).happyDOM.settings.disableIframePageLoading = true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  sessionStorage.clear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("product workspace interactions", () => {
  it("opens the imported product with its exact source links and does not start paid work", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() => respond({ products: [product] }));
    const onOpen = vi.fn();
    await render(<ProductCatalogue onOpen={onOpen} onSearch={vi.fn()} />);
    expect(container.textContent).toContain("Kompresor do opon");
    expect(container.textContent).not.toContain("Z gotowym podglądem strony");
    expect(container.textContent).not.toContain("etapów");
    expect(
      container.querySelector('a[href="https://shop.example/product"]'),
    ).toBeTruthy();
    // Cały wiersz otwiera produkt obok listy, w zakładce z linii stanu („Następny krok: AliExpress”).
    await click(container.querySelector(".product-row .row-title") as HTMLElement);
    expect(onOpen).toHaveBeenLastCalledWith("p1", "supplier");
    await click(container.querySelector(".product-row .row-track") as HTMLElement);
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls.every(([, init]) => init?.method === "GET")).toBe(
      true,
    );
  });
  it("keeps the same search request id after an uncertain response and keeps search target and cost defaults", async () => {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      if (url.endsWith("/start")) {
        bodies.push(JSON.parse(String(init?.body)));
        return respond({ error: "Utracono odpowiedź" }, 503);
      }
      return respond({ sessions: [], configured: true });
    });
    await render(<SearchPage onOpen={vi.fn()} onBack={vi.fn()} />);
    await click(button("Szukaj produktów"));
    await click(button("Szukaj produktów"));
    expect(bodies).toHaveLength(2);
    expect(bodies[0].request_id).toBe(bodies[1].request_id);
    expect(bodies[0].target).toBe(10);
    expect(container.textContent).toContain("Do 5 kredytów");
  });
  it("shows interrupted analysis and resumes the saved session instead of buying a new stage", async () => {
    const calls: { url: string; body?: unknown }[] = [];
    const session = {
      id: "s1",
      product_id: "p1",
      stage: "ads",
      status: "interrupted",
      message: "Przerwano podczas wdrożenia",
      created_at: "2026-09-29T18:00:00Z",
      costs: { gethookd_credits: 0.1, unknown: true },
    };
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const url = String(input);
      calls.push({ url, body: init?.body });
      if (url.includes("/resume"))
        return respond({ id: "s1", status: "running" });
      if (url.includes("/sessions/"))
        return respond({ session, calls: [], assets: [] });
      return respond({
        product,
        stages: [{ key: "ads", status: "interrupted", session_id: "s1" }],
        sessions: [session],
        assets: [],
      });
    });
    await render(
      <ProductWorkspace id="p1" initialTab="ads" onBack={vi.fn()} />,
    );
    expect(container.textContent).toContain("Przerwano");
    expect(container.textContent).not.toContain("Przerwano podczas wdrożenia");
    expect(container.textContent).not.toContain("Część kosztów czeka na potwierdzenie");
    await click(button("Wznów z zapisanych danych"));
    expect(calls.some((call) => call.url === "/api/sessions/s1/resume")).toBe(
      true,
    );
    expect(calls.some((call) => call.url.endsWith("/start"))).toBe(false);
  });


  it("renders archived product thumbnails while rejecting unsafe image addresses", async () => {
    await render(
      <ProductImage
        product={{ ...product, image_url: "/api/assets/thumb1" }}
      />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "/api/assets/thumb1",
    );
    await render(
      <ProductImage
        product={{ ...product, image_url: "javascript:alert(1)" }}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
    await render(
      <ProductImage
        product={{ ...product, image_url: "//untrusted.example/photo" }}
      />,
    );
    expect(container.querySelector("img")).toBeNull();
  });
  it("shows referenced cached files from an earlier session without mixing in unrelated historical assets", async () => {
    const session = {
      id: "new-creatives",
      stage: "creatives",
      status: "completed",
      created_at: "2026-09-30T07:00:00Z",
      result: {
        summary: "Gotowa infografika",
        creatives: [{ title: "Infografika", asset_id: "reused1" }],
      },
    };
    const old = {
      id: "reused1",
      session_id: "older-creatives",
      kind: "generated",
      name: "Gotowa infografika.png",
      metadata: { visual_review: { product_match: true, publication_ready: true, publication_issues: [] } },
      mime_type: "image/png",
      url: "/api/assets/reused1",
    };
    const unrelated = {
      ...old,
      id: "unrelated",
      name: "Stara wersja.png",
      url: "/api/assets/unrelated",
    };
    vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
      String(input).includes("/sessions/")
        ? respond({ session, calls: [], assets: [] })
        : respond({
            product,
            stages: [
              { key: "ads", status: "completed", result: { ads: [{ id: 1 }] } },
              { key: "creatives", status: "completed", session_id: "new-creatives" },
            ],
            sessions: [session],
            assets: [old, unrelated],
          }),
    );
    await render(
      <ProductWorkspace id="p1" initialTab="creatives" onBack={vi.fn()} />,
    );
    expect(
      container.querySelector('img[src="/api/assets/reused1"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('a[href="/api/assets/reused1"]'),
    ).toBeTruthy();
    expect(container.textContent).not.toContain("Stara wersja.png");
  });

  it("does not show an irrelevant resume warning for a completed discovery session", async () => {
    const session = {
      id: "search1",
      status: "complete",
      result_count: 1,
      created_at: "2026-09-30T07:00:00Z",
      can_resume: false,
      resume_reason: "Wznawiać można tylko przerwane wyszukiwanie.",
    };
    vi.spyOn(globalThis, "fetch").mockImplementation((input) =>
      String(input).endsWith("/search1")
        ? respond({ session, results: [product], calls: [] })
        : respond({ sessions: [session], configured: true }),
    );
    await render(<SearchPage onOpen={vi.fn()} onBack={vi.fn()} />);
    expect(container.textContent).toContain("Gotowe");
    expect(container.textContent).not.toContain("Wznawiać można tylko");
  });
  it("only offers an explicit new AI call when the server allows continuation after a model timeout", async () => {
    let allowContinuation = false;
    const requests: { path: string; body: unknown }[] = [];
    const session = () => ({
      id: "timed-out-model",
      stage: "store",
      status: "failed",
      created_at: "2026-09-30T07:00:00Z",
      can_resume: false,
      can_continue_after_model_timeout: allowContinuation,
      costs: { unknown: true },
    });
    vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      const path = String(input);
      if (init?.method === "POST") {
        requests.push({ path, body: JSON.parse(String(init.body)) });
        return respond({ id: "timed-out-model", status: "queued" });
      }
      return path.includes("/sessions/")
        ? respond({ session: session(), calls: [], assets: [] })
        : respond({
            product,
            stages: [
              { key: "store", status: "failed", session_id: "timed-out-model" },
            ],
            sessions: [session()],
            assets: [],
          });
    });
    await render(
      <ProductWorkspace
        key="denied"
        id="p1"
        initialTab="store"
        onBack={vi.fn()}
      />,
    );
    expect(container.textContent).not.toContain(
      "Wznów z zapisanych danych",
    );
    expect(requests).toHaveLength(0);
    allowContinuation = true;
    await render(
      <ProductWorkspace
        key="allowed"
        id="p1"
        initialTab="store"
        onBack={vi.fn()}
      />,
    );
    expect(container.textContent).not.toContain("Jej koszt pozostaje nieznany");
    expect(container.textContent).not.toContain(
      "Tej sesji nie można teraz wznowić",
    );
    expect(requests).toHaveLength(0);
    await click(button("Wznów z zapisanych danych"));
    expect(requests).toEqual([
      {
        path: "/api/sessions/timed-out-model/resume",
        body: { acknowledge_model_timeout: true },
      },
    ]);
  });

  it("separates rejected generated product images, unreviewed files, sampled video reviews and logos", async () => {
    const rejected = {
      id: "d1000011-0000-4000-a000-000000000011",
      kind: "generated",
      name: "sloik-hero-otwieracz.jpg",
      mime_type: "image/jpeg",
      url: "/api/assets/d1000011-0000-4000-a000-000000000011",
      metadata: {
        purpose: "product",
        needs_product_review: true,
        visual_review: {
          product_match: false,
          coverage: "images_and_sampled_frames",
          discrepancies: [
            "Wygenerowana podstawa ma ząbkowaną krawędź zamiast gładkiego brzegu widocznego w źródle.",
          ],
        },
      },
    };
    const waiting = {
      ...rejected,
      id: "waiting",
      name: "Do oceny.jpg",
      metadata: { purpose: "product" },
    };
    const reviewed = {
      ...rejected,
      id: "reviewed",
      name: "Wybrane klatki.mp4",
      mime_type: "video/mp4",
      metadata: {
        purpose: "product",
        visual_review: {
          product_match: true,
          coverage: "images_and_sampled_frames",
          discrepancies: [],
        },
      },
    };
    const logo = {
      ...rejected,
      id: "logo",
      name: "sloik-logo-proposed.jpg",
      metadata: {
        purpose: "logo",
        needs_product_review: false,
        visual_review: { product_match: null },
      },
    };
    await render(<AssetGallery assets={[rejected, waiting, reviewed, logo]} />);
    const cards = Array.from(container.querySelectorAll("article.asset-card"));
    expect(cards[0].textContent).toContain(
      "Nie używać — niezgodny z produktem",
    );
    expect(cards[0].textContent).toContain("ząbkowaną krawędź");
    expect(cards[0].textContent).not.toContain("Materiał naszej marki");
    expect(cards[1].textContent).toContain("Wymaga oceny");
    expect(cards[2].textContent).toContain("Sprawdzono wybrane klatki filmu");
    expect(cards[2].textContent).toContain(
      "nie całego filmu ani działania produktu",
    );
    expect(cards[3].textContent).toContain("Wygenerowane logo marki");
    expect(cards[3].textContent).not.toContain("Wymaga oceny");
    expect(cards[3].textContent).not.toContain("niezgodny z produktem");
  });
  it("does not treat correct product geometry as publication approval when branding or claims fail", async () => {
    const base = {
      id: "geometry-good",
      kind: "generated",
      name: "Słoik produkt.jpg",
      mime_type: "image/jpeg",
      url: "/api/assets/geometry-good",
      metadata: {
        purpose: "product",
        visual_review: {
          product_match: true,
          coverage: "images_and_sampled_frames",
        },
      },
    };
    const rejected = {
      ...base,
      id: "bad-copy",
      metadata: {
        ...base.metadata,
        visual_review: {
          ...base.metadata.visual_review,
          publication_ready: false,
          publication_issues: [
            "Na grafice widnieje Słoimi zamiast Słoik.",
            "Nie potwierdzono obietnicy otwierania bez wysiłku.",
          ],
        },
      },
    };
    const approved = {
      ...base,
      id: "checked",
      metadata: {
        ...base.metadata,
        visual_review: {
          ...base.metadata.visual_review,
          publication_ready: true,
          publication_issues: [],
        },
      },
    };
    await render(<AssetGallery assets={[rejected, base, approved]} />);
    const cards = Array.from(container.querySelectorAll("article.asset-card"));
    expect(cards[0].textContent).toContain("Nie używać — wymaga poprawek");
    expect(cards[0].textContent).toContain("Słoimi zamiast Słoik");
    expect(cards[0].textContent).toContain("Nie potwierdzono obietnicy");
    expect(cards[0].textContent).not.toContain("Ocena publikacji pozytywna");
    expect(cards[1].textContent).toContain(
      "Zgodność produktu sprawdzona; publikacja wymaga oceny",
    );
    expect(cards[1].textContent).not.toContain("Ocena publikacji pozytywna");
    expect(cards[2].textContent).toContain("Ocena publikacji pozytywna");
    expect(cards[2].textContent).toContain("Sprawdzono wygląd na obrazie");
    expect(cards[2].textContent).toContain(
      "Nie jest to test działania produktu",
    );
  });


});
