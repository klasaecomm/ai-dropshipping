import { expect, it } from "vitest";
import { paletteColors } from "./palette";

it("kolory marki: najpierw główny, drugi i akcent — nie tło i tekst", () => {
  // Kolejność kluczy, w jakiej oddaje je baza (jsonb: od najkrótszych).
  const fromDb = { bg: "#F5F8FA", dark: "#102F38", text: "#182C35", light: "#FFFFFF", accent: "#E9AD54", primary: "#146B73", secondary: "#A8B8C2" };
  expect(paletteColors(fromDb).map(([role]) => role)).toEqual(["primary", "secondary", "accent", "dark", "bg", "light", "text"]);
  expect(paletteColors({ extra: "#000000", primary: "#111111" }).map(([role]) => role)).toEqual(["primary", "extra"]);
});
