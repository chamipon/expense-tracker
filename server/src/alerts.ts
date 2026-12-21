import { randomUUID } from "node:crypto";
import Expense from "./models/expense";
import Household from "./models/household";

export type AlertSettings = {
  thresholdCents: number | null;
};
export type AlertState = AlertSettings & {
  active: string[];
  events: {
    id: string;
    debtor: string;
    amountCents: number;
    thresholdCents: number;
    at: string;
  }[];
};
export type Entry = {
  householdId: unknown;
  currency: string;
  isDeleted?: boolean;
  payments: { userId: unknown; amountCents: number }[];
  shares: { userId: unknown; owedCents: number }[];
};
export function settings(body: AlertSettings): AlertSettings {
  const { thresholdCents } = body;
  if (
    thresholdCents !== null &&
    (!Number.isSafeInteger(thresholdCents) ||
      thresholdCents < 0 ||
      thresholdCents > 99999999999)
  )
    throw Error("Enter a non-negative threshold in CAD.");

  return { thresholdCents };
}

export function evaluate(
  home: string,
  entries: Entry[],
  previous?: AlertState,
  config: AlertSettings | undefined = previous,
): AlertState | undefined {
  if (!config) return;
  const { thresholdCents } = config;
  const events = previous?.events.slice() || [];
  const active: string[] = [];
  if (thresholdCents !== null) {
    const owed = new Map<string, number>();
    function add(id: unknown, n: number) {
      const key = String(id);
      owed.set(key, (owed.get(key) || 0) + n);
    }
    for (const e of entries) {
      if (e.isDeleted || e.currency !== "CAD" || String(e.householdId) !== home)
        continue;
      for (const p of e.payments) add(p.userId, -p.amountCents);
      for (const s of e.shares) add(s.userId, s.owedCents);
    }
    for (const [debtor, amountCents] of owed) {
      if (amountCents <= thresholdCents) continue;
      active.push(debtor);
      if (!previous?.active.includes(debtor)) {
        events.unshift({
          id: randomUUID(),
          at: new Date().toISOString(),
          debtor,
          amountCents,
          thresholdCents,
        });
      }
    }
  }
  return { thresholdCents, active, events: events.slice(0, 100) };
}

// Serialize read/compute/write operations for the shared API process.
let queue = Promise.resolve();
export function refreshAlerts(id: unknown, config?: AlertSettings) {
  const run = queue.then(async () => {
    const household = await Household.findById(id).lean();
    if (!household) return;
    if (!config && !household.alerts) {
      await Household.updateOne({ _id: id }, { $inc: { syncRevision: 1 } });
      return;
    }
    const entries = await Expense.find({
      householdId: String(id),
      isDeleted: false,
      currency: "CAD",
    })
      .select("householdId currency payments shares")
      .lean();
    const alerts = evaluate(String(id), entries, household.alerts, config);
    await Household.updateOne(
      { _id: id },
      { $set: { alerts }, $inc: { syncRevision: 1 } },
    );
    return alerts;
  });
  queue = run.then(
    () => {},
    () => {},
  );
  return run;
}
export async function afterChange(id: unknown) {
  // A notification failure must never make a saved expense look unsaved.
  try {
    await refreshAlerts(id);
  } catch (error) {
    console.error("Balance alert refresh failed", error);
  }
}
