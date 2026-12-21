import type { Totals } from "./finance";
import type { Allocation, Kind } from "./imports";

export type Breakdown = "Category" | "Merchant" | "Income source";
export type Group = {
  month: string;
  name: string;
  value: number;
  type: Breakdown;
};
export type ReportData = {
  months: Record<string, Totals>;
  groups: Group[];
  limited: boolean;
};
export type Drill = { type: Breakdown; name: string };

export function shiftMonth(month: string, offset: number) {
  const [year, m] = month.split("-").map(Number);
  const index = year * 12 + m - 1 + offset;
  return (
    String(Math.floor(index / 12)).padStart(4, "0") +
    "-" +
    String((index % 12) + 1).padStart(2, "0")
  );
}
export function periodMonths(end: string, length: number) {
  return Array.from({ length }, (_, i) => shiftMonth(end, i + 1 - length));
}
export function summarize(data: ReportData, months: string[]) {
  let income = 0,
    spending = 0,
    credits = 0,
    recorded = 0;
  for (const month of months) {
    const t = data.months[month];
    if (!t) continue;
    income += t.income;
    spending += t.spending;
    credits += t.credits;
    recorded++;
  }
  const net = income - spending;
  return {
    income,
    spending,
    credits,
    net,
    recorded,
    rate: income ? net / income : null,
    average: recorded ? Math.round(spending / recorded) : null,
  };
}
export function contribution(
  r: {
    kind: Kind;
    merchant: string;
    cents: number;
    allocations?: Allocation[];
  },
  d: Drill,
) {
  if (d.type === "Income source")
    return r.kind === "Income" && r.merchant === d.name ? -r.cents : null;
  if (r.kind !== "Expense" && r.kind !== "Refund") return null;
  if (d.type === "Merchant") return r.merchant === d.name ? r.cents : null;
  if (!r.allocations?.length)
    return d.name === "Uncategorized" ? r.cents : null;
  const parts = r.allocations.filter((p) => p.category === d.name);
  return parts.length
    ? Math.sign(r.cents) * parts.reduce((n, p) => n + p.cents, 0)
    : null;
}
