// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BrandView, brandCards } from "./components/research-brand";
// Potwierdzenia zleceń (lib/generation) są sprawdzane w confirm-generation.test.tsx; tu zgoda jest automatyczna.
vi.mock("./lib/generation", async original => ({ ...(await original<typeof import("./lib/generation")>()), confirmGeneration: vi.fn(async () => true) }));

// Zestawy marki: paleta + logo w tej palecie; wybór zestawu bez rysowania; siatka zestawów po prawej.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { await act(async () => root.unmount()); container.remove(); });
const palette = (primary: string, accent: string) => ({ primary, secondary: "#E9C46A", accent, bg: "#FFF8F0", text: "#2B1D14", light: "#FBEBDD", dark: "#3D2416" });
const sets = [
  { palette_name: "Ceglasty i piasek", mood: "ciepła, ziemista", palette: palette("#B4532A", "#2A9D8F"), logo_asset_id: "s1", logo_style: "minimalistyczny", logo_idea: "Kropla" },
  { palette_name: "Lazur i szałwia", mood: "chłodna, czysta", palette: palette("#2F6FDE", "#7B61FF"), logo_asset_id: "s2", logo_style: "geometryczny", logo_idea: "Fala" },
  { palette_name: "Cytryna i malina", mood: "odważna, radosna", palette: palette("#F2C230", "#D7263D"), logo_asset_id: "s3", logo_style: "organiczny", logo_idea: "Słońce" },
];
/** Wynik marki z zestawami (kształt z backend/visual-brand.ts setsResult). */
const setsResult = {
  brand_flow: "research_v2", brand_scope: "visual_v1", name: "Grillmistrz", name_options: ["Termia", "Ciepłek"], approval: { status: "pending" },
  sets, chosen_set: 1, palette: sets[1].palette, palette_name: sets[1].palette_name, logo_asset_id: "s2", logo_mark_asset_id: "s2", logo_style: "geometryczny",
  palette_options: sets.map(set => ({ nazwa: set.palette_name, nastroj: set.mood, palette: set.palette })),
  logo_candidates: [...sets.map((set, index) => ({ asset_id: set.logo_asset_id, style: set.logo_style, set: index, palette_name: set.palette_name, palette: set.palette })),
    { asset_id: "old", style: "geometryczny", set: 1, palette_name: "Lazur i szałwia", palette: sets[1].palette, edited_from: null }],
};
const assets = new Map(["s1", "s2", "s3", "old"].map(id => [id, { id, url: `/api/assets/${id}` } as any]));
const button = (label: string) => [...container.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
const click = (element: Element) => act(async () => { element.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
const render = (props: Partial<Parameters<typeof BrandView>[0]> = {}) => act(async () => root.render(<BrandView result={setsResult} assets={assets} active={false} busy={false} onChange={() => {}} {...props} />));

it("trzy zestawy w siatce: logo, paleta jednym paskiem, nazwa palety; wybrany wyróżniony", async () => {
  await render();
  const cards = [...container.querySelectorAll(".brand-set")];
  expect(cards).toHaveLength(3);
  expect(cards.map(card => card.querySelector("img")?.getAttribute("src"))).toEqual(["/api/assets/s1", "/api/assets/s2", "/api/assets/s3"]);
  expect(cards.map(card => card.querySelector(".brand-set-name strong")?.textContent)).toEqual(["Ceglasty i piasek", "Lazur i szałwia", "Cytryna i malina"]);
  expect(cards.map(card => card.hasAttribute("data-current"))).toEqual([false, true, false]);
  expect(cards[1].textContent).toContain("Wybrany");expect(cards[1].querySelector("button")).toBeNull();
  // Paleta zestawu: 7 kolorów w jednym pasku, kody tylko w podpowiedziach.
  expect(cards[0].querySelectorAll(".brand-strip i")).toHaveLength(7);
  expect(cards[0].querySelector(".brand-strip i")?.getAttribute("title")).toBe("#B4532A · główny");
  expect(cards[0].querySelector(".brand-strip")?.textContent).toBe("");
  expect((container.querySelector(".brand-sets") as HTMLElement).style.getPropertyValue("--cols")).toBe("3");
});

it("lewy panel bez długich kodów hex: kropki z kodem w podpowiedzi, nazwa, chipy nazw i akcje", async () => {
  await render();
  const side = container.querySelector(".pane-side")!;
  expect(side.textContent).not.toMatch(/#[0-9A-F]{6}/i);
  expect([...side.querySelectorAll(".brand-swatches i")].map(i => i.getAttribute("title"))).toContain("#2F6FDE · główny");
  // Zatwierdzenie i stan marki stoją w pasku etapu (jedna główna akcja), nie drugi raz w treści.
  expect(side.querySelector(".brand-approval")).toBeNull();
  expect(side.querySelector("h3")?.textContent).toBe("Grillmistrz");
  expect(side.querySelector(".brand-title-palette")?.textContent).toBe("Lazur i szałwia");
  // Jeden panel zmiany: „Nowa wersja” (nazwa, propozycje, kolory, jedna akcja) albo „Popraw”; bez osobnych bloków.
  const studio = side.querySelectorAll(".brand-studio");
  expect(studio).toHaveLength(1);
  expect([...studio[0].querySelectorAll(":scope > .segmented button")].map(b => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([["Nowa wersja", "true"], ["Popraw", "false"]]);
  expect([...studio[0].querySelectorAll(".brand-chip")].map(b => b.textContent)).toEqual(["Grillmistrzobecna", "Termia", "Ciepłek"]);
  expect(studio[0].querySelectorAll(".brand-go")).toHaveLength(1);
  expect(side.querySelector(".brand-names, .brand-actions")).toBeNull();
  // Poprawka z wyborem części; domyślnie logo wybranego zestawu.
  await click(button("Popraw"));
  expect(side.querySelector(".brand-fix .filter-menu summary")?.textContent).toBe("Logo · Lazur i szałwia");
  expect(side.querySelector(".brand-go")).toBeNull();
  expect(container.textContent).not.toContain("Zaproponuj inne palety");expect(container.textContent).not.toContain("Inne warianty logo");
});

it("wybór zestawu, nowe logo i kolory (panel zmiany), przywrócenie wcześniejszej wersji i poprawka logo wysyłają zmianę", async () => {
  const onChange = vi.fn();
  await render({ onChange });
  const choose = [...container.querySelectorAll(".brand-set button")];
  expect(choose.map(b => b.textContent)).toEqual(["Wybierz", "Wybierz"]);
  await click(choose[1]);await click(choose[0]);
  // Nowe logo i kolory zleca panel zmiany w lewym panelu, nie pod siatką zestawów.
  expect(container.querySelector(".pane-main")!.textContent).not.toContain("Nowe zestawy");
  await click(button("Generuj nowe logo i kolory"));
  // Wcześniejsze wersje zwinięte pod jednym przełącznikiem.
  const history = container.querySelector(".brand-history") as HTMLDetailsElement;
  expect(history.open).toBe(false);expect(history.querySelector("summary")?.textContent).toBe("Wcześniejsze wersje (1)");
  await click(history.querySelector("button")!);
  await click(button("Popraw"));
  const input = container.querySelector(".brand-fix textarea") as HTMLTextAreaElement;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "pogrub nazwę"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button("Popraw logo"));
  expect(onChange.mock.calls.map(c => c[0])).toEqual([{ kind: "palette", index: 2 }, { kind: "palette", index: 0 }, { kind: "palettes" }, { kind: "logo", asset_id: "old" }, { kind: "remark", part: "logo", text: "pogrub nazwę" }]);
});

it("w trakcie zmiany marki nie ma akcji wyboru ani poprawek", async () => {
  await render({ active: true });
  expect(container.querySelectorAll(".brand-set button")).toHaveLength(0);
  expect(container.querySelector(".brand-studio")).toBeNull();expect(container.querySelector(".brand-fix")).toBeNull();
});

it("marka sprzed zestawów: obecne logo i dwa warianty w siatce, reszta we wcześniejszych wersjach, palety jak dotąd", () => {
  const legacy = { brand_scope: "visual_v1", palette: sets[0].palette, palette_name: "Ceglasty i piasek", logo_asset_id: "a", logo_mark_asset_id: "a",
    logo_candidates: ["e", "a", "b", "c", "d"].map(id => ({ asset_id: id, style: "geometryczny", ...(id === "e" ? { palette: "Ceglasty i piasek", edited_from: "a" } : {}) })), palette_options: [] };
  const { sets: hasSets, cards, history } = brandCards(legacy);
  expect(hasSets).toBe(false);
  expect(cards.map(card => [card.id, card.current, card.name])).toEqual([["a", true, "Ceglasty i piasek"], ["e", false, "Ceglasty i piasek"], ["b", false, "geometryczny"]]);
  expect(history.map(item => item.choose)).toEqual([{ kind: "logo", asset_id: "c" }, { kind: "logo", asset_id: "d" }]);
});
