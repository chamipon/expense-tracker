import test from "node:test";
import assert from "node:assert/strict";
import {
  balances,
  even,
  valid,
  sharesFor,
  parseCents,
  priorSplit,
  suggest,
} from "../frontend/lib/ledger.ts";

function record(payer, amountCents, split) {
  return {
    description: "Sobeys",
    payments: [{ userId: payer, amountCents }],
    shares: sharesFor(amountCents, payer, split),
  };
}
test("CAD amounts and percentages", () => {
  assert.equal(parseCents("84.32"), 8432);
  for (const bad of ["1.002", "-1", "1e2", "0", ""])
    assert.equal(parseCents(bad), 0);
  for (const split of [{ a: 99 }, { a: -1, b: 101 }, { a: NaN }, {}])
    assert.equal(valid(split), false);
  assert.ok(valid({ a: 67.25, b: 32.75 }));
});
test("equal shares stay within one cent even for large bills", () => {
  for (let count = 1; count <= 12; count++) {
    const ids = Array.from({ length: count }, (_, i) => "member" + i);
    const split = even(ids);
    assert.ok(valid(split));
    for (const amount of [1, 2, 500, 1000001]) {
      const shares = sharesFor(amount, ids[0], split);
      assert.equal(
        shares.reduce((n, s) => n + s.netCents, 0),
        0,
      );
      for (const s of shares)
        assert.ok(Math.abs(s.owedCents - amount / count) < 1);
    }
  }
});
test("a partial repayment reduces debt, then a final payment clears it", () => {
  const bill = record("a", 8432, { a: 60, b: 40 });
  assert.deepEqual(balances([bill]), [{ from: "b", to: "a", amount: 3373 }]);
  const partial = record("b", 1000, { a: 100, b: 0 });
  assert.equal(balances([bill, partial])[0].amount, 2373);
  assert.deepEqual(
    balances([bill, partial, record("b", 2373, { a: 100, b: 0 })]),
    [],
  );
});
test("three members can net debts across different payers", () => {
  assert.deepEqual(
    balances([
      record("a", 10000, { a: 50, b: 30, c: 20 }),
      record("b", 3000, { a: 100, b: 0, c: 0 }),
    ]),
    [{ from: "c", to: "a", amount: 2000 }],
  );
});
test("suggestions rank frequent names and retain the latest exact split", () => {
  const latest = record("a", 1, { a: 60, b: 40 });
  const other = { ...latest, description: "Sobeys Express" };
  const entries = [
    other,
    latest,
    { ...latest, description: "SOBEYS" },
    { ...latest, kind: "settlement", description: "Sobeys refund" },
  ];
  assert.deepEqual(suggest(entries, " sob"), [latest, other]);
  assert.deepEqual(priorSplit(latest, ["a", "b"], {}), { a: 60, b: 40 });
});
