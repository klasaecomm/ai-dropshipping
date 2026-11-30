import { expect, it } from "vitest";
import { canReceive } from "./for-other-product";

it("wygląd można przenieść tylko do produktu z SKU AliExpress, researchem i zatwierdzoną marką", () => {
  const product = (brand: any, supplierReady = true, research = true): any => ({ id: "p", name: "Filtr", stages: [
    { key: "supplier", status: "completed", result: { selected_product: { ready: supplierReady } } },
    ...(research ? [{ key: "research", status: "completed", result: { key_facts: {} } }] : []),
    ...(brand ? [{ key: "brand", status: "completed", result: brand }] : []),
  ] });
  expect(canReceive(product({ name: "Zorza", approval: { status: "approved" } }))).toBe(true);
  expect(canReceive(product({ name: "Zorza" }))).toBe(true);
  expect(canReceive(product({ name: "Zorza", approval: { status: "pending" } }))).toBe(false);
  expect(canReceive(product({ name: "Zorza" }, false))).toBe(false);
  expect(canReceive(product({ name: "Zorza" }, true, false))).toBe(false);
  expect(canReceive(product(null))).toBe(false);
  const stale = product({ name: "Zorza" });stale.stages[1].outdated = "Ten research powstał według starej metody.";
  expect(canReceive(stale)).toBe(false);
});
