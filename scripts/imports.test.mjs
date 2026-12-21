import test from "node:test";
import assert from "node:assert/strict";
import {
  guess,
  mapped,
  unseen,
  day,
  merchantKey,
  suggestMatch,
  privateLabel,
  payment,
  ruleFor,
  parseCSV,
} from "../frontend/lib/imports.ts";
test("CSV handles a BOM, escaped quotes, newlines, CRLF and signed CAD", () => {
  const raw =
    '\uFEFFDate,Description,Amount\r\n2026-03-01,"Sobeys, ""West""\nStore","($1,234.56)"\r\n2026-03-04,Return,20.00';
  const { lines, invalid } = mapped(raw, guess(raw));
  assert.deepEqual(invalid, []);
  assert.equal(lines[0].merchant, 'Sobeys, "West" Store');
  assert.deepEqual(
    lines.map((x) => x.cents),
    [123456, -2000],
  );
  assert.throws(() => parseCSV('a,"b', ","));
  assert.equal(privateLabel("GAS 1234 1234 1234 1234"), "GAS ••••");
});
test("debit and credit, decimal comma, invalid and ambiguous entries", () => {
  const raw =
    "Date;Payee;Debit;Credit\n29/02/2024;A;1.230,40;\n30/02/2024;B;12;\n20/04/2024;C;;10,50\n01/01/2025;D;10;10";
  const { lines, invalid } = mapped(raw, {
    ...guess(raw),
    format: "dmy",
    decimal: ",",
  });
  assert.deepEqual(
    lines.map((l) => l.cents),
    [123040, -1050],
  );
  assert.deepEqual(invalid, [3, 5]);
  assert.equal(day("1/5/2026", "mdy"), "2026-01-05");
  const tab = "02/01/2026\tCafe\t5.34";
  assert.equal(
    mapped(tab, {
      ...guess(tab),
      date: 0,
      description: 1,
      amount: 2,
      mode: "positive",
      format: "mdy",
    }).lines[0].cents,
    534,
  );
});
test("statement overlap keeps repeated purchases and respects the selected account", () => {
  const line = { date: "2026-05-02", merchant: "Supermarket", cents: 5500 };
  const existing = [{ ...line, account: "A", state: "excluded" }];
  assert.equal(unseen([line, line], existing, "A").length, 1);
  assert.equal(unseen([line, line], existing, "B").length, 2);
  assert.equal(unseen([line], existing, "A").length, 0);
});
test("match by payer, date, amount and merchant, including scheduled payments", () => {
  const line = { date: "2026-05-03", merchant: "SOBEYS #0443", cents: 3500 };
  const base = {
    _id: "1",
    description: "Sobeys",
    expenseDate: "2026-05-01",
    amountCents: 3500,
    payments: [{ userId: "me" }],
    currency: "CAD",
    scheduleId: "bill",
  };
  const wrong = [
    { ...base, expenseDate: "2026-03-20" },
    { ...base, amountCents: 3550 },
    { ...base, payments: [{ userId: "other" }] },
    { ...base, kind: "settlement" },
  ];
  assert.equal(
    suggestMatch(line, wrong, [], new Set(), "me").candidate,
    undefined,
  );
  const other = {
    ...base,
    _id: "2",
    description: "Shell",
    expenseDate: line.date,
  };
  const result = suggestMatch(line, [other, base], [], new Set(), "me");
  assert.equal(result.candidate, base);
  assert.equal(result.ambiguous, true);
  assert.equal(
    suggestMatch(line, [base], [], new Set(["1"]), "me").candidate,
    undefined,
  );
  assert.ok(
    suggestMatch(
      line,
      [],
      [{ template: base, next: line.date }],
      new Set(),
      "me",
    ).upcoming,
  );
  assert.equal(merchantKey(line.merchant), "sobeys");
  assert.equal(
    ruleFor(line, [{ match: "sobeys", action: "share" }]).action,
    "share",
  );
  assert.ok(payment({ merchant: "PAYMENT - THANK YOU" }));
});
