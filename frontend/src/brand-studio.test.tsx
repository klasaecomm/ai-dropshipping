// @vitest-environment happy-dom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ProductWorkspace, brandChangeText } from "./components/visual-product-workspace";

// Panel zmiany marki w produkcie („Inna nazwa”, „Nowe logo i kolory” w jednym dolnym panelu): kliknięcie nazwy tylko wybiera, anulowane potwierdzenie
// zostawia szkic i nic nie wysyła, zgoda — dokładnie jedno zlecenie z nazwą i nowymi zestawami; wybór zapisanego zestawu bez pytania.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setTimeout(r, 0)); };
const dialog = () => document.querySelector<HTMLElement>(".app-confirm");
const answer = async (yes: boolean) => { await act(async () => { dialog()!.querySelector<HTMLButtonElement>(yes ? ".app-confirm-yes" : ".app-confirm-no")!.click(); await flush(); }); };
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).click(); await flush(); }); };
beforeEach(() => { host = document.createElement("div"); host.id = "root"; document.body.append(host); root = createRoot(host); sessionStorage.clear(); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); document.querySelectorAll(".app-confirm").forEach(n => n.remove()); vi.restoreAllMocks(); });

const palette = (primary: string) => ({ primary, secondary: "#F1E2B8", accent: "#7A3E48", bg: "#FFFDF8", text: "#2B1D14", light: "#FBF3E4", dark: "#2E2224" });
const sets = [["Miodowy poranek", "#E2BD6B", "s1"], ["Różany puch", "#D98BA0", "s2"], ["Nocne niebo", "#3B4A7A", "s3"]]
  .map(([name, primary, id]) => ({ palette_name: name, mood: "ciepła", palette: palette(primary), logo_asset_id: id, logo_style: "minimalistyczny", logo_idea: "Korona" }));
const brand = { brand_flow: "research_v2", brand_scope: "visual_v1", name: "aksamitka", name_options: ["bajkowa", "wieczorna", "cichykwiat", "niedzielka"],
  sets, chosen_set: 0, palette: sets[0].palette, palette_name: sets[0].palette_name, logo_asset_id: "s1", logo_mark_asset_id: "s1", logo_style: "minimalistyczny",
  logo_candidates: sets.map((set, index) => ({ asset_id: set.logo_asset_id, style: set.logo_style, set: index, palette_name: set.palette_name, palette: set.palette })),
  approval: { status: "approved" }, summary: "Marka gotowa." };
async function mountBrand() {
  const posts: { url: string; body: any }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (init?.method === "POST") { posts.push({ url, body: JSON.parse(String(init.body)) }); return Response.json({ id: "new", created: true }, { status: 202 }); }
    if (url.includes("/api/sessions/")) return Response.json({ session: { id: "b1", stage: "brand", status: "completed", result: brand, created_at: "2026-10-30" }, calls: [], assets: [] });
    return Response.json({ product: { id: "p1", name: "podgrzewany szlafrok", brand_name: "CosyRobe" },
      stages: [{ key: "supplier", status: "completed", result: { selected_product: { ready: true } } }, { key: "research", status: "completed", result: { key_facts: { audience: "Mamy" }, documents: {} } },
        { key: "brand", status: "completed", session_id: "b1", result: brand }], sessions: [], assets: [] });
  });
  await act(async () => { root.render(<ProductWorkspace id="p1" initialTab="brand" onBack={() => {}} />); await flush(); });
  await act(flush);
  return posts;
}
const chip = (name: string) => [...host.querySelectorAll<HTMLButtonElement>(".brand-studio .brand-chip")].find(b => b.firstChild?.textContent === name)!;
const go = () => host.querySelector<HTMLButtonElement>(".brand-studio .brand-go")!;

it("nazwa z propozycji + nowe zestawy: wybór nic nie zleca, anulowanie zostawia szkic, zgoda — jedno zlecenie z nazwą", async () => {
  const posts = await mountBrand();
  const studio = host.querySelector(".pane-side .brand-studio")!;
  expect(studio).not.toBeNull();
  await click(chip("bajkowa"));
  expect(posts).toHaveLength(0);expect(dialog()).toBeNull();
  expect(go().textContent).toBe("Generuj markę „bajkowa”");
  await click(go());
  const box = dialog()!;
  expect(box.querySelector(".app-confirm-title")!.textContent).toBe("Wygenerować markę „bajkowa” z nowymi kolorami?");
  expect([...box.querySelectorAll("dt")].map(d => d.textContent)).toEqual(["Powstanie", "Zostaje", "Czas", "Zakres"]);
  expect(box.textContent).toContain("Nazwa „bajkowa” i 3 nowe zestawy");
  expect(box.textContent).toContain("Obecna wersja „aksamitka” w historii");
  expect(box.textContent).toContain("Nową propozycję zobaczysz w panelu do zatwierdzenia. Gotowe kreacje i strony sklepów nie są przebudowywane");
  expect(box.querySelector(".app-confirm-yes")!.textContent).toBe("Generuj markę „bajkowa”");
  // Anulowanie: zero zleceń, ten sam szkic (wybrana nazwa, ta sama akcja).
  await answer(false);
  expect(posts).toHaveLength(0);
  expect(chip("bajkowa").getAttribute("aria-checked")).toBe("true");
  expect(go().textContent).toBe("Generuj markę „bajkowa”");
  await click(go());
  await answer(true);
  expect(posts.map(p => p.url)).toEqual(["/api/products/p1/stages/brand/start"]);
  expect(posts[0].body).toMatchObject({ from_session: "b1", change: { kind: "palettes", name: "bajkowa" }, request_id: expect.any(String) });
});

it("własna nazwa w obecnych kolorach: jedno zlecenie zmiany nazwy; poprawka uwagą i wybór zapisanego zestawu", async () => {
  const posts = await mountBrand();
  const input = host.querySelector(".brand-studio .brand-own-name input") as HTMLInputElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Kocynka"); input.dispatchEvent(new Event("input", { bubbles: true })); await flush(); });
  await click([...host.querySelectorAll<HTMLButtonElement>(".brand-studio button")].find(b => b.textContent === "Obecne")!);
  expect(go().textContent).toBe("Generuj logo „Kocynka”");
  await click(go());
  expect(dialog()!.querySelector(".app-confirm-title")!.textContent).toBe("Zmienić nazwę na „Kocynka”?");
  expect(dialog()!.textContent).toContain("Logo każdego z 3 zestawów narysowane od nowa z nazwą „Kocynka”");
  await answer(true);
  expect(posts.map(p => p.body.change)).toEqual([{ kind: "name", name: "Kocynka" }]);
  // Wybór zapisanego zestawu: bez rysowania i bez pytania.
  await click([...host.querySelectorAll<HTMLButtonElement>(".brand-set button")].find(b => b.textContent === "Wybierz")!);
  expect(dialog()).toBeNull();
  expect(posts.map(p => p.body.change)).toEqual([{ kind: "name", name: "Kocynka" }, { kind: "palette", index: 1 }]);
  // „Popraw”: uwaga do wybranej części, z potwierdzeniem.
  await click([...host.querySelectorAll<HTMLButtonElement>(".brand-studio > .segmented button")].find(b => b.textContent === "Popraw")!);
  const textarea = host.querySelector(".brand-fix textarea") as HTMLTextAreaElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "pogrub koronę"); textarea.dispatchEvent(new Event("input", { bubbles: true })); await flush(); });
  await click(host.querySelector<HTMLButtonElement>(".brand-fix button[type=submit]")!);
  expect(dialog()!.querySelector(".app-confirm-title")!.textContent).toBe("Poprawić logo?");
  await answer(true);
  expect(posts.map(p => p.body.change).at(-1)).toEqual({ kind: "remark", part: "logo", text: "pogrub koronę" });
  expect(posts).toHaveLength(3);
});

it("w trakcie zmiany marki panel mówi, co powstaje — z wybraną nazwą", () => {
  expect(brandChangeText({ kind: "palettes", name: "bajkowa" }, "running")).toBe("Trwa rysowanie trzech nowych zestawów (paleta i logo) z nazwą „bajkowa”.");
  expect(brandChangeText({ kind: "palettes" }, "running")).toBe("Trwa rysowanie trzech nowych zestawów (paleta i logo). Nazwa zostaje.");
});
