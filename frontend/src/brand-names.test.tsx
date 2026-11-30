// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrandView, brandDraftChange } from "./components/research-brand";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx i brand-studio.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Marka: panel „Nowa wersja” —
// nazwa (obecna, propozycja albo własna) z propozycjami i ich odświeżeniem, kolory i jedna akcja; chip nazwy tylko wybiera.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const result = { brand_flow: "research_v2", brand_scope: "visual_v1", name: "Świdrek", name_options: ["Wiertuś", "Dokładnik", "świdrek"], palette: { primary: "#244B5A" }, approval: { status: "pending" }, logo_candidates: [] };
const button = (label: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
const go = () => container.querySelector<HTMLButtonElement>(".brand-go")!;
const chips = () => [...container.querySelectorAll<HTMLButtonElement>(".brand-studio .brand-chip")];
const click = (element: Element) => act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const type = (value: string) => act(async () => {
  const input = container.querySelector(".brand-own-name input") as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true }));
});

it("nazwa i kolory dają jedno zlecenie: obecna nazwa — nowe zestawy; nowa nazwa — zestawy z tą nazwą albo logo w obecnych kolorach", () => {
  expect(brandDraftChange("Świdrek", "", true)).toEqual({ kind: "palettes" });
  expect(brandDraftChange("Świdrek", " świdrek ", true)).toEqual({ kind: "palettes" });
  expect(brandDraftChange("Świdrek", "Dokładnik", true)).toEqual({ kind: "palettes", name: "Dokładnik" });
  expect(brandDraftChange("Świdrek", "Dokładnik", false)).toEqual({ kind: "name", name: "Dokładnik" });
  expect(brandDraftChange("Świdrek", "", false)).toBeNull();
});

it("chip tylko wybiera, główna akcja mówi, co powstanie i zleca jedną zmianę; propozycje odświeża akcja przy nazwie", async () => {
  const onChange = vi.fn();
  await act(async () => root.render(<BrandView result={result} assets={new Map()} active={false} busy={false} onChange={onChange} />));
  // Obecna nazwa pierwsza i wybrana; jej powtórka w propozycjach nie jest drugim chipem.
  expect(chips().map(n => n.textContent)).toEqual(["Świdrekobecna", "Wiertuś", "Dokładnik"]);
  expect(chips().map(n => n.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  expect(go().textContent).toBe("Generuj nowe logo i kolory");
  // Przy obecnej nazwie „Obecne” kolory to brak zmiany — wyłączone.
  expect(button("Obecne").disabled).toBe(true);
  await click(chips()[2]);
  // Sam wybór niczego nie zleca.
  expect(onChange).not.toHaveBeenCalled();
  expect(chips().map(n => n.getAttribute("aria-checked"))).toEqual(["false", "false", "true"]);
  expect(go().textContent).toBe("Generuj markę „Dokładnik”");
  await click(go());
  await click(button("Obecne"));
  expect(go().textContent).toBe("Generuj logo „Dokładnik”");
  await click(go());
  await click(button("Inne propozycje"));
  // Własna nazwa zastępuje wybór chipa; jedna litera to jeszcze nie nazwa.
  await type("B");
  expect(chips().filter(n => n.getAttribute("aria-checked") === "true")).toHaveLength(0);
  expect(go().disabled).toBe(true);
  await type("Borek");
  await click(button("Nowe"));
  expect(go().textContent).toBe("Generuj markę „Borek”");
  await click(go());
  // Powrót do obecnej nazwy czyści własną i przywraca nowe kolory.
  await click(chips()[0]);
  expect((container.querySelector(".brand-own-name input") as HTMLInputElement).value).toBe("");
  expect(go().textContent).toBe("Generuj nowe logo i kolory");
  await click(go());
  expect(onChange.mock.calls.map(c => c[0])).toEqual([{ kind: "palettes", name: "Dokładnik" }, { kind: "name", name: "Dokładnik" }, { kind: "names" }, { kind: "palettes", name: "Borek" }, { kind: "palettes" }]);
});

it("marka bez propozycji proponuje je jednym przyciskiem przy nazwie", async () => {
  const onChange = vi.fn();
  await act(async () => root.render(<BrandView result={{ ...result, name_options: undefined }} assets={new Map()} active={false} busy={false} onChange={onChange} />));
  expect(chips().map(n => n.textContent)).toEqual(["Świdrekobecna"]);
  await click(button("Zaproponuj nazwy"));
  expect(onChange).toHaveBeenCalledWith({ kind: "names" });
});

it("w trakcie zlecenia (busy) wybór i akcje są wyłączone", async () => {
  await act(async () => root.render(<BrandView result={result} assets={new Map()} active={false} busy={true} onChange={() => {}} />));
  expect(chips().every(n => n.disabled)).toBe(true);
  expect(go().disabled).toBe(true);expect(button("Inne propozycje").disabled).toBe(true);
});

it("pod nazwą widać wolną domenę .com z odczytu przy wyborze nazwy", async () => {
  const check = (results: any[]) => ({ ...result, name: "Lampio", domain_check: { checked_at: "2026-10-20T12:00:00Z", results } });
  const text = async (r: any) => { await act(async () => root.render(<BrandView result={r} assets={new Map()} active={false} busy={false} onChange={() => {}} />)); return container.querySelector(".brand-domain")?.textContent ?? null; };
  expect(await text(check([{ name: "Lampio", exact: "lampio.example", exact_available: true, available: ["lampio.example"] }]))).toBe("Wolna domena: lampio.example");
  expect(await text(check([{ name: "Lampio", exact: "lampio.example", exact_available: false, available: ["getlampio.example"] }]))).toBe("Wolna domena: getlampio.example (lampio.example zajęta)");
  expect(await text(check([{ name: "Lampio", exact: "lampio.example", exact_available: false, available: [] }]))).toBe("Brak wolnej domeny .com dla tej nazwy");
  expect(await text(result)).toBeNull();
});
