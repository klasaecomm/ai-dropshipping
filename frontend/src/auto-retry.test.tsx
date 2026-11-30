// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProductCatalogue } from "./App";
import { ProductWorkspace } from "./components/product-workspace";
import { nextStepOf } from "./components/next-step";
import { autoRetryNote } from "./lib/auto-retry";
import { needsAction, trackOf } from "./lib/pipeline";

// Automatyczne ponawianie: zaplanowana próba to spokojna notatka w toku, nie błąd i nie „Wymaga akcji”;
// błąd wraca dopiero po wyczerpaniu prób albo przy porażce dla człowieka — z krótkim „co zrobić”.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
const flush = async () => { await act(async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 0)); }); };
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); }); await flush(); };
const byText = (label: string) => [...container.querySelectorAll("button")].find(item => item.textContent?.trim().startsWith(label))!;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); localStorage.clear(); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); });

const at = "2026-10-11T19:40:00Z";
const hhmm = new Date(at).toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" });
const retrying = { key: "store", status: "partial", session_id: "s1", next_auto_retry_at: at, auto_retries: 1, auto_recovery: { klasa: "partial_download", powod: "strona konkurencji nie wczytała się w całości" } };
const product = (id: string, stages: any[]) => ({ id, name: `Produkt ${id}`, family: "", brand_name: "Marka", landing_page: "https://shop.example/p", share_url: "", created_at: "2026-10-07T10:00:00Z", stages });

describe("automatyczne ponawianie w panelu", () => {
  it("lista: zaplanowane ponowienie to praca w toku („Generuje się”), nie błąd", async () => {
    const failing = { key: "supplier", status: "failed", session_id: "s2", next_auto_retry_at: at, auto_retries: 0, auto_recovery: { klasa: "transient", powod: "odpowiedź AI urwała się w trakcie" } };
    const track = trackOf({ stages: [failing] as any });
    expect(track.find(block => block.key === "supplier")).toMatchObject({ state: "running", note: "ponawiam automatycznie" });
    expect(needsAction(track)).toBe(false);
    expect(nextStepOf({ stages: [failing] as any })).toBeNull();
    // Po wyczerpaniu prób etap wraca jako błąd do zrobienia.
    const exhausted = { ...failing, next_auto_retry_at: null, auto_retries: 3, auto_recovery: { klasa: "exhausted", komunikat: "Ponowiłem automatycznie 3 razy." } };
    expect(needsAction(trackOf({ stages: [exhausted] as any }))).toBe(true);
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ products: [product("ponawia", [failing]), product("blad", [{ key: "supplier", status: "failed", session_id: "s3" }])] }));
    await act(async () => { root.render(<ProductCatalogue onOpen={() => {}} onSearch={() => {}} />); });
    await flush();
    const option = (label: string) => [...container.querySelectorAll(".filter-option")].find(item => item.querySelector(".filter-option-text")?.childNodes[0]?.textContent === label)!;
    const titles = () => [...container.querySelectorAll(".product-row .row-title")].map(item => item.textContent);
    expect(option("Błąd").querySelector(".filter-count")?.textContent).toBe("1");
    await click(option("Błąd"));
    expect(titles()).toEqual(["Produkt blad"]);
    await click(option("Błąd"));
    await click(option("Generuje się"));
    expect(titles()).toEqual(["Produkt ponawia"]);
  });

  it("produkt: „Ponawiam automatycznie · próba 2/3 · ok. HH:MM” zamiast błędu; po wyczerpaniu prób komunikat, co zrobić", async () => {
    let session: any = { id: "s1", product_id: "p1", stage: "store", status: "partial", message: "Zapisano wynik częściowy. Sprawdź wskazane braki.", created_at: at,
      result: { source_mode: "download_v1", render_error: "Strona nie udostępniła widocznego produktu i załadowanych zdjęć; nie zapisano pustego podglądu lub ekranu blokady.", missing_requirements: ["Nie przygotowano rzeczywistego podglądu sklepu."] },
      next_auto_retry_at: at, auto_retries: 1, auto_recovery: retrying.auto_recovery, can_resume: true };
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/sessions/")) return Response.json({ session, calls: [], assets: [] });
      return Response.json({ product: product("p1", []), stages: [{ ...retrying, result: session.result, next_auto_retry_at: session.next_auto_retry_at, auto_recovery: session.auto_recovery, auto_retries: session.auto_retries }], sessions: [session], assets: [] });
    });
    await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="store" onBack={vi.fn()} />); });
    await flush();
    const note = container.querySelector('.status-note[data-tone="running"]');
    expect(note?.textContent).toContain(`Ponawiam automatycznie · próba 2/3 · ok. ${hhmm}`);
    expect(note?.textContent).toContain("strona konkurencji nie wczytała się w całości");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.textContent).not.toContain("Wznów z zapisanych danych");
    expect(byText("Zatrzymaj")).toBeTruthy();
    expect(container.querySelector(".stage-head")?.textContent).toContain("Ponawiam");

    await act(async () => root.unmount());
    root = createRoot(container);
    session = { ...session, next_auto_retry_at: null, auto_retries: 3, auto_recovery: { klasa: "exhausted", powod: "strona konkurencji nie wczytała się w całości", komunikat: "Ponowiłem automatycznie 3 razy (strona konkurencji nie wczytała się w całości), bez skutku. Wznów ręcznie później albo zgłoś problem." } };
    await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="store" onBack={vi.fn()} />); });
    await flush();
    expect(container.querySelector('.status-note[data-tone="running"]')).toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("Ponowiłem automatycznie 3 razy");
    expect(byText("Wznów z zapisanych danych")).toBeTruthy();
  });

  it("trwająca próba automatyczna ma numer próby; zwykła praca nie", () => {
    expect(autoRetryNote({ status: "running", auto_recovery: { proba: 2 } })).toEqual({ title: "Ponawiam automatycznie · próba 2/3" });
    expect(autoRetryNote({ status: "running", auto_recovery: null })).toBeNull();
    // Konkret z błędu: który limit, usługa i konto — nie sam ogólny powód.
    expect(autoRetryNote({ status: "failed", next_auto_retry_at: "2026-11-04T10:20:00Z", auto_retries: 1, auto_recovery: { klasa: "transient", powod: "chwilowy limit zapytań u dostawcy", szczegol: "bramka modeli, HTTP 429" } })?.text)
      .toBe("Powód: chwilowy limit zapytań u dostawcy (bramka modeli, HTTP 429). Gotowe wyniki zostają.");
    expect(autoRetryNote({ status: "failed", auto_retries: 3, auto_recovery: { klasa: "exhausted" } })).toBeNull();
  });
});
