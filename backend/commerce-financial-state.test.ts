// Odczyt stanu Stripe dla księgi, bez bazy.
import { describe, expect, it, vi } from "vitest";
import { readStripeFinancialState } from "./commerce-finance";
import type { StripeRead } from "./commerce-stripe";
const expected = { paymentIntentId: "pi_test", amount: 10000, currency: "pln" };
const charge = {
  object: "charge",
  id: "ch_test",
  payment_intent: "pi_test",
  amount: 10000,
  amount_captured: 10000,
  amount_refunded: 0,
  currency: "pln",
  paid: true,
  captured: true,
  status: "succeeded",
  disputed: false,
  balance_transaction: "txn_charge",
};
const refund = (id = "re_test", status = "succeeded") => ({
  object: "refund",
  id,
  charge: "ch_test",
  payment_intent: "pi_test",
  amount: 100,
  currency: "pln",
  created: 123,
  status,
  balance_transaction: "txn_" + id,
  failure_balance_transaction: status === "failed" ? "txn_reversal_" + id : null,
});
const dispute = (status = "needs_response") => ({
  object: "dispute",
  id: "du_test",
  charge: "ch_test",
  payment_intent: "pi_test",
  amount: 1000,
  currency: "pln",
  created: 123,
  status,
  balance_transactions: [],
});
function balance(path: string) {
  const id = path.split("/").at(-1)!;
  const amount = id === "txn_charge" ? 10000 : -100;
  return {
    object: "balance_transaction",
    id,
    amount,
    fee: 0,
    net: amount,
    currency: "pln",
    created: 123,
    status: "available",
    source: null,
  };
}
function reader(
  refunds: unknown[] = [],
  disputes: unknown[] = [],
  override: Record<string, unknown> = {},
) {
  return vi.fn(async (path: string) =>
    path.startsWith("/v1/balance_transactions/")
      ? balance(path)
      : path.startsWith("/v1/charges/")
        ? {
            ...charge,
            amount_refunded: refunds.reduce<number>(
              (n, r) =>
                n +
                ((r as { status: string; amount: number }).status === "succeeded"
                  ? (r as { amount: number }).amount
                  : 0),
              0,
            ),
            ...override,
          }
        : {
            object: "list",
            data: path.startsWith("/v1/refunds") ? refunds : disputes,
            has_more: false,
          },
  );
}
describe("aktualny stan zwrotów i sporów Stripe", () => {
  it("uzgadnia płatność BLIK z identyfikatorem py_ oraz jej zwrot i spór", async () => {
    const read = reader(
      [{ ...refund(), charge: "py_test" }],
      [{ ...dispute(), charge: "py_test" }],
      { id: "py_test", disputed: true },
    );
    const state = await readStripeFinancialState(read, "py_test", expected);
    expect(state.chargeId).toBe("py_test");
    expect(state.adjustments.map(({ kind }) => kind)).toEqual(["refund", "dispute"]);
  });
  it("odrzuca identyfikator, który nie jest obciążeniem Stripe", async () => {
    await expect(readStripeFinancialState(reader(), "pi_test", expected)).rejects.toThrow(
      "Missing Stripe charge id",
    );
  });
  it("odczytuje wszystkie strony, zamiast ucinać listę do 10/100 zwrotów", async () => {
    const read = reader();
    read.mockImplementation(async (path) => {
      if (path.startsWith("/v1/charges/")) return { ...charge, amount_refunded: 101 };
      if (path.startsWith("/v1/balance_transactions/")) return balance(path);
      if (path.startsWith("/v1/disputes")) return { object: "list", data: [], has_more: false };
      const cursor = new URL("https://stripe.test" + path).searchParams.get("starting_after");
      return {
        object: "list",
        data: cursor
          ? [{ ...refund("re_last"), amount: 1 }]
          : Array.from({ length: 100 }, (_, i) => ({ ...refund("re_" + i), amount: 1 })),
        has_more: !cursor,
      };
    });
    const r = await readStripeFinancialState(read, "ch_test", expected);
    expect(r.adjustments).toHaveLength(101);
    expect(read.mock.calls.some(([path]) => path.includes("starting_after=re_99"))).toBe(true);
  });
  it.each(["pending", "requires_action", "succeeded", "failed", "canceled"])(
    "zachowuje aktualny stan zwrotu %s",
    async (status) => {
      const r = await readStripeFinancialState(
        reader([refund(undefined, status)]),
        "ch_test",
        expected,
        { kind: "refund", id: "re_test" },
      );
      expect(r.adjustments[0]).toMatchObject({ kind: "refund", status, amount: 100 });
    },
  );
  it.each([
    "warning_needs_response",
    "warning_under_review",
    "warning_closed",
    "needs_response",
    "under_review",
    "won",
    "lost",
    "prevented",
  ])("zachowuje aktualny stan sporu %s", async (status) => {
    const r = await readStripeFinancialState(reader([], [dispute(status)]), "ch_test", expected, {
      kind: "dispute",
      id: "du_test",
    });
    expect(r.adjustments[0]).toMatchObject({ kind: "dispute", status, amount: 1000 });
  });
  it.each([
    { payment_intent: "pi_other" },
    { currency: "eur" },
    { amount: 9999 },
    { captured: false },
  ])("nie zapisuje obcej lub niezgodnej płatności %j", async (override) => {
    await expect(
      readStripeFinancialState(reader([], [], override), "ch_test", expected),
    ).rejects.toThrow();
  });
  it.each([
    { charge: "ch_other" },
    { currency: "eur" },
    { amount: -1 },
    { amount: "100" },
    { status: "unknown" },
  ])("odrzuca niezgodny zwrot %j", async (override) => {
    await expect(
      readStripeFinancialState(reader([{ ...refund(), ...override }]), "ch_test", expected),
    ).rejects.toThrow();
  });
  it("brak zdarzenia na liście jest powodem ponowienia, nie wyzerowania rozliczenia", async () => {
    await expect(
      readStripeFinancialState(reader(), "ch_test", expected, { kind: "refund", id: "re_delayed" }),
    ).rejects.toThrow("not visible yet");
  });
  it("zmiana obciążenia podczas pobierania stron unieważnia cały odczyt", async () => {
    let reads = 0;
    const base = reader([refund()]);
    const read: StripeRead = async (path) =>
      path.startsWith("/v1/charges/")
        ? { ...charge, amount_refunded: reads++ ? 100 : 0 }
        : base(path);
    await expect(readStripeFinancialState(read, "ch_test", expected)).rejects.toThrow("changed");
  });
  it("powtórzony kursor nie daje podwójnej kwoty ani nieskończonej pętli", async () => {
    const read: StripeRead = async (path) =>
      path.startsWith("/v1/charges/")
        ? charge
        : { object: "list", data: [refund()], has_more: true };
    await expect(readStripeFinancialState(read, "ch_test", expected)).rejects.toThrow();
  });
  it("awaria jednej listy odrzuca również dane z drugiej", async () => {
    const read: StripeRead = async (path) => {
      if (path.startsWith("/v1/disputes")) throw Error("HTTP503");
      return reader([refund()])(path);
    };
    await expect(readStripeFinancialState(read, "ch_test", expected)).rejects.toThrow("HTTP503");
  });
});

describe("rzeczywiste ruchy salda", () => {
  it("cofnięcie nieudanego zwrotu przywraca dokładną kwotę bez utraty obciążenia", async () => {
    const base = reader([refund("re_failed", "failed")]);
    const read: StripeRead = async (path) => {
      if (path.includes("txn_reversal_")) return { ...balance(path), amount: 100, net: 100 };
      return base(path);
    };
    const state = await readStripeFinancialState(read, "ch_test", expected);
    expect(state.balanceTransactions).toHaveLength(3);
    expect(state.balanceTransactions.reduce((n, b) => n + b.net, 0)).toBe(10000);
  });
  it("ta sama transakcja wymieniona kilka razy jest pobierana i liczona raz", async () => {
    const d = {
      ...dispute("lost"),
      balance_transactions: [{ id: "txn_shared" }, { id: "txn_shared" }],
    };
    const read = reader([{ ...refund(), balance_transaction: "txn_shared" }], [d]);
    const state = await readStripeFinancialState(read, "ch_test", expected);
    expect(state.balanceTransactions).toHaveLength(2);
    expect(
      read.mock.calls.filter(([path]) => path === "/v1/balance_transactions/txn_shared"),
    ).toHaveLength(1);
  });
  it.each([
    { net: 9999 },
    { id: "txn_other" },
    { amount: 10.5 },
    { currency: "" },
    { status: "unknown" },
  ])("odrzuca niezgodny ruch salda %j", async (change) => {
    const read: StripeRead = async (path) =>
      path.startsWith("/v1/balance_transactions/")
        ? { ...balance(path), ...change }
        : reader()(path);
    await expect(readStripeFinancialState(read, "ch_test", expected)).rejects.toThrow();
  });
  it("nie uznaje nieudanego zwrotu za zakończony bez ruchu przywracającego środki", async () => {
    await expect(
      readStripeFinancialState(
        reader([{ ...refund("re_failed", "failed"), failure_balance_transaction: null }]),
        "ch_test",
        expected,
      ),
    ).rejects.toThrow("reversal");
  });
  it("nie przyjmuje niespójnej listy zwrotów przy niezmienionym Charge", async () => {
    await expect(
      readStripeFinancialState(reader([refund()], [], { amount_refunded: 0 }), "ch_test", expected),
    ).rejects.toThrow("totals disagree");
  });
});
