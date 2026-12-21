import {
  merchantKey,
  type Inbox,
  type Kind,
  type Row,
  type Line,
  type Allocation,
} from "./imports";

export function kindOf(row: Pick<Row, "cents" | "state" | "kind">): Kind {
  return (
    row.kind ??
    (row.cents > 0 ? "Expense" : row.state === "refund" ? "Refund" : "Credit")
  );
}
export function classify(line: Line, box: Inbox) {
  const match = merchantKey(line.merchant);
  const incoming = line.cents < 0;
  return box.financeRules?.find(
    (r) => r.match === match && r.incoming === incoming,
  );
}
export type Totals = { income: number; spending: number; credits: number };
export type SharedAccount = {
  owner: string;
  id: string;
  name: string;
  type: string;
  months: Record<string, Totals>;
  rows?: (Line & { kind: Kind; allocations?: Allocation[] })[];
};
export function total(rows: Row[]) {
  const result: Totals = { income: 0, spending: 0, credits: 0 };
  for (const row of rows) {
    const kind = kindOf(row);
    if (kind === "Expense" || kind === "Refund") result.spending += row.cents;
    if (kind === "Income") result.income -= row.cents;
    if (kind === "Credit") result.credits -= row.cents;
  }
  return result;
}
export function matches(row: Row, other: Row) {
  return (
    row.account !== other.account &&
    !row.expense &&
    !other.expense &&
    !row.counterpart &&
    !other.counterpart &&
    row.cents === -other.cents &&
    Math.abs(Date.parse(row.date) - Date.parse(other.date)) <= 7 * 86400000
  );
}
