import { expect, it } from "vitest";
import { AUTOSTOP_DEFAULTS, breakEvenPrice, breakevenRoas, decide, effectiveRules, sumAdSets } from "./meta-autostop";

const be = breakevenRoas({ price: 13999, cogs: 3500, currency: "PLN", country: "PL" });
const w = (spend: number, purchases = 0, revenue = 0) => ({ spend, purchases, revenue, price: 139.99, currency: "PLN", breakeven: be });

it("liczy próg opłacalności z ceny netto, kosztu AliExpress i prowizji Stripe (×4 i VAT 23% → ok. 1,85)", () => {
  // 139,99 zł: netto 113,81 − koszt 35,00 − Stripe (1,5% + 1 zł = 3,10) = 75,71 → 139,99 / 75,71 = 1,849.
  expect(be).toEqual({ roas: 1.85, loss: false });
  expect(breakevenRoas({ price: 2999, cogs: 2500, currency: "PLN", country: "PL" })).toMatchObject({ roas: null, loss: true });
  // Cło i opłaty UE paczki: 18,73 zł przy 9,31 zł towaru z dostawą — bez opłat próg 4,04, z 26,83 zł opłat strata.
  expect(breakevenRoas({ price: 1873, cogs: 931, currency: "PLN", country: "PL" })).toEqual({ roas: 4.04, loss: false });
  expect(breakevenRoas({ price: 1873, cogs: 931, currency: "PLN", country: "PL", importFee: 2683 })).toMatchObject({ roas: null, loss: true, reason: expect.stringContaining("cła") });
  // Najniższa cena bez straty: (9,31 + 26,83 + 1 zł Stripe) ÷ (1/1,23 − 1,5%) = 46,55 zł.
  expect(breakEvenPrice({ cogs: 931, currency: "PLN", country: "PL", importFee: 2683 })).toBe(4655);
  expect(breakevenRoas({ price: 2999, cogs: null, currency: "PLN", country: "PL" })).toMatchObject({ roas: null, loss: false, reason: expect.stringContaining("kosztu AliExpress") });
  expect(breakevenRoas({ price: 2999, cogs: 500, currency: "USD", country: "US" })).toMatchObject({ roas: null, reason: expect.stringContaining("VAT") });
  // Niemcy: VAT 19% i stała prowizja w euro.
  expect(breakevenRoas({ price: 3999, cogs: 1000, currency: "EUR", country: "DE" }).roas).toBeCloseTo(3999 / (3999 / 1.19 - 1000 - (3999 * 0.015 + 25)), 1);
});

it("wstrzymuje zestaw bez zakupu dopiero po wydaniu ceny produktu", () => {
  expect(decide(AUTOSTOP_DEFAULTS, w(139.98))).toEqual({ pause: false });
  expect(decide(AUTOSTOP_DEFAULTS, w(140))).toMatchObject({ pause: true, rule: "no_sale", reason: expect.stringContaining("bez zakupu") });
  // Jeden zakup (z Meta albo z naszych zamówień) zatrzymuje regułę „bez zakupu”.
  expect(decide(AUTOSTOP_DEFAULTS, w(300, 1, 139.99))).toEqual({ pause: false });
});

it("po 3× cenie wstrzymuje zestaw z ROAS poniżej progu, a dobry zostawia", () => {
  expect(decide(AUTOSTOP_DEFAULTS, w(419, 1, 139.99))).toEqual({ pause: false });
  expect(decide(AUTOSTOP_DEFAULTS, w(420, 1, 139.99))).toMatchObject({ pause: true, rule: "low_roas", reason: expect.stringContaining("ROAS 0,33") });
  expect(decide(AUTOSTOP_DEFAULTS, w(420, 6, 839.94))).toEqual({ pause: false });
  expect(decide(AUTOSTOP_DEFAULTS, w(420, 4, 559.96))).toMatchObject({ pause: true, rule: "low_roas", reason: expect.stringContaining("ROAS 1,33") });
  // Własny próg ROAS z kampanii zastępuje próg opłacalności.
  expect(decide(effectiveRules({ minRoas: 1.2 }), w(420, 4, 559.96))).toEqual({ pause: false });
  expect(decide(effectiveRules({ minRoas: 1.5 }), w(420, 4, 559.96))).toMatchObject({ pause: true, rule: "low_roas" });
  // Cena poniżej kosztów: każda sprzedaż to strata.
  expect(decide(AUTOSTOP_DEFAULTS, { ...w(420, 9, 1200), breakeven: { roas: null, loss: true } })).toMatchObject({ pause: true, rule: "low_roas", reason: expect.stringContaining("strata") });
  // Bez progu (brak kosztu/VAT) i bez własnego minRoas reguła ROAS milczy.
  expect(decide(AUTOSTOP_DEFAULTS, { ...w(420, 1, 10), breakeven: { roas: null, loss: false } })).toEqual({ pause: false });
});

it("nadpisanie zestawu bije kampanię, wyłączony automat i brak ceny nie pauzują", () => {
  expect(effectiveRules({ noSaleSpendX: 2, enabled: true }, { noSaleSpendX: 0.5, minRoas: null })).toEqual({ ...AUTOSTOP_DEFAULTS, noSaleSpendX: 0.5 });
  expect(decide(effectiveRules({ noSaleSpendX: 2 }), w(200))).toEqual({ pause: false });
  expect(decide(effectiveRules(null, { enabled: false }), w(5000))).toMatchObject({ pause: false, note: expect.stringContaining("wyłączony") });
  expect(decide(AUTOSTOP_DEFAULTS, { ...w(5000), price: 0 })).toMatchObject({ pause: false, note: expect.stringContaining("Brak ceny") });
});

it("sumuje dzienne wyniki Meta na zestaw", () => {
  const t = sumAdSets([{ adsetId: "120001", spend: "10.5", purchases: "1", purchaseValue: "139.99" }, { adsetId: "120001", spend: "4.5" }, { adsetId: "x", spend: "9" }, { adSetId: "120002", spend: 3 }]);
  expect(Object.fromEntries(t)).toEqual({ "120001": { spend: 15, purchases: 1, value: 139.99 }, "120002": { spend: 3, purchases: 0, value: 0 } });
  // Okno od dnia (włącznie): wcześniejsze dni zestawu się nie liczą.
  const days = [{ dateStart: "2026-10-18", adsetId: "120001", spend: "7" }, { dateStart: "2026-10-19", adsetId: "120001", spend: "5" }, { dateStart: "2026-10-18", adsetId: "120002", spend: "2" }];
  expect(Object.fromEntries(sumAdSets(days, (id) => (id === "120001" ? "2026-10-19" : "2026-10-01")))).toEqual({ "120001": { spend: 5, purchases: 0, value: 0 }, "120002": { spend: 2, purchases: 0, value: 0 } });
});
