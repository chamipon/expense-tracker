import type { Expense, User, Household, Schedule } from "./api/types";
export type Split = Record<string, number>;
export type Ledger = {
  home: Household | null;
  people: User[];
  entries: Expense[];
  schedules: Schedule[];
};
export const presets = [
  "Groceries",
  "Dining",
  "Housing",
  "Utilities",
  "Transport",
  "Shopping",
  "Entertainment",
  "Health",
  "Pets",
  "Other",
];
export const money = (value: number) =>
  new Intl.NumberFormat("en-CA", { currency: "CAD", style: "currency" }).format(
    value / 100,
  );
export function today(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function parseCents(raw: string) {
  const n = Math.round(Number(raw) * 100);
  return /^(?:\d+\.?\d{0,2}|\.\d{1,2})$/.test(raw) && n > 0 && n <= 99999999999
    ? n
    : 0;
}
// Allocate leftover cents in order of fractional remainder, breaking ties by member order.
export function allocate(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const result = exact.map(Math.floor);
  const order = exact
    .map((n, i) => ({ i, r: n - result[i] }))
    .sort((a, b) => b.r - a.r);
  const left = total - result.reduce((a, b) => a + b, 0);
  for (const { i } of order.slice(0, left)) result[i]++;
  return result;
}
export function even(ids: string[]): Split {
  const parts = allocate(
    10000,
    ids.map(() => 1),
  );
  return Object.fromEntries(ids.map((id, i) => [id, parts[i] / 100]));
}
export function valid(split: Split) {
  const parts = Object.values(split);
  return (
    parts.every((n) => Number.isFinite(n) && n >= 0 && n <= 100) &&
    Math.abs(parts.reduce((a, b) => a + b, 0) - 100) < 0.00001
  );
}
export function sharesFor(amount: number, payer: string, split: Split) {
  const ids = Object.keys(split);
  // A rounded equal split (e.g. 33.34/33.33/33.33) should still divide the bill evenly.
  const equal = even(ids);
  const isEqual = ids.every((id) => split[id] === equal[id]);
  const owed = allocate(
    amount,
    ids.map((id) => (isEqual ? 1 : Math.round(split[id] * 100))),
  );
  return ids.map((userId, i) => {
    const paidCents = userId === payer ? amount : 0;
    return {
      userId,
      percent: split[userId],
      paidCents,
      owedCents: owed[i],
      netCents: paidCents - owed[i],
    };
  });
}
export function priorSplit(e: Expense, ids: string[], fallback: Split) {
  if (e.shares.some((s) => !ids.includes(s.userId))) return fallback;
  const inferred = allocate(
    10000,
    e.shares.map((s) => s.owedCents),
  );
  const split: Split = Object.fromEntries(ids.map((id) => [id, 0]));
  e.shares.forEach(
    (s, i) => (split[s.userId] = s.percent ?? inferred[i] / 100),
  );
  return valid(split) ? split : fallback;
}
export function balances(entries: Expense[]) {
  const net = new Map<string, number>();
  const add = (id: string, n: number) => net.set(id, (net.get(id) || 0) + n);
  for (const e of entries) {
    e.payments.forEach((p) => add(p.userId, p.amountCents));
    e.shares.forEach((s) => add(s.userId, -s.owedCents));
  }
  const people = Array.from(net, ([id, n]) => ({ id, n })).sort(
    (a, b) => a.n - b.n,
  );
  const transfers = [];
  let i = 0,
    j = people.length - 1;
  while (i < j && people[i].n < 0 && people[j].n > 0) {
    const amount = Math.min(-people[i].n, people[j].n);
    transfers.push({ from: people[i].id, to: people[j].id, amount });
    people[i].n += amount;
    people[j].n -= amount;
    if (!people[i].n) i++;
    if (!people[j].n) j--;
  }
  return transfers;
}
export type Transfer = ReturnType<typeof balances>[number];
export function suggest(entries: Expense[], text: string) {
  const matches = new Map<string, { expense: Expense; count: number }>();
  const query = text.trim().toLowerCase();
  for (const expense of entries) {
    const key = expense.description.trim().toLowerCase();
    if (expense.kind === "settlement" || !key.startsWith(query)) continue;
    const seen = matches.get(key);
    if (seen) seen.count++;
    else matches.set(key, { expense, count: 1 });
  }
  return [...matches.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map((v) => v.expense);
}
