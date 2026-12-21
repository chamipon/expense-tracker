import { afterChange } from "./alerts";
import type { Request, Response } from "./http";
import { createHash } from "node:crypto";
import mongoose, { Types, Schema } from "mongoose";
import Expense, { assertExpenseBalances } from "./models/expense";
import Household from "./models/household";

const frequencies = [
  "Daily",
  "Weekly",
  "Every two weeks",
  "Monthly",
  "Quarterly",
  "Yearly",
];
export type Schedule = {
  _id: string;
  householdId: string;
  template: Record<string, unknown>;
  frequency: string;
  anchor: number;
  next: string;
  until: string;
  paused: boolean;
  version: number;
};
export type Posted = {
  _id: string;
  householdId: string;
  expenseDate: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  scheduleId: string;
};
export interface Store {
  list: (householdId?: string) => Promise<Schedule[]>;
  members: (id: string) => Promise<string[] | undefined>;
  commit: (
    old: Schedule | undefined,
    next: Schedule | null,
    posted: Posted[],
  ) => Promise<boolean>;
}
export const Recurring =
  (mongoose.models.Recurring as mongoose.Model<Schedule> | undefined) ??
  mongoose.model<Schedule>(
    "Recurring",
    new Schema<Schedule>(
      {
        _id: String,
        householdId: { type: String, index: true },
        template: Schema.Types.Mixed,
        frequency: String,
        anchor: Number,
        next: String,
        until: String,
        paused: Boolean,
        version: Number,
      },
      { versionKey: false },
    ),
  );

export const database: Store = {
  async list(householdId) {
    return Recurring.find(householdId ? { householdId } : {}).lean();
  },
  async members(id) {
    const h = await Household.findById(id);
    return h?.members.map((m) => String(m.userId));
  },
  async commit(old, next, posted) {
    // Stable occurrence IDs make retries safe, even after a crash between the two writes.
    if (posted.length)
      await Expense.bulkWrite(
        posted.map((row) => ({
          updateOne: {
            filter: { _id: row._id },
            update: { $setOnInsert: new Expense(row).toObject() },
            upsert: true,
            timestamps: false,
          },
        })),
      );
    if (posted.length) await afterChange(posted[0].householdId);
    if (!old) {
      await Recurring.create(next!);
      return true;
    }
    const match = { _id: old._id, version: old.version };
    if (!next) return (await Recurring.deleteOne(match)).deletedCount === 1;
    return (await Recurring.replaceOne(match, next)).matchedCount === 1;
  },
};

export function day() {
  if (process.env.HEARTH_TIME_ZONE)
    return new Intl.DateTimeFormat("sv-SE", {
      timeZone: process.env.HEARTH_TIME_ZONE,
    }).format(new Date());
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}
function checkDate(date: string) {
  if (
    typeof date !== "string" ||
    !/^\d{4}-\d\d-\d\d$/.test(date) ||
    date < "1900-01-01" ||
    date > "9998-12-31" ||
    new Date(date).toISOString().slice(0, 10) !== date
  )
    throw Error("Enter a valid date.");
}
export function advance(date: string, frequency: string, anchor: number) {
  const d = new Date(date);
  const days =
    frequency === "Daily"
      ? 1
      : frequency === "Weekly"
        ? 7
        : frequency === "Every two weeks"
          ? 14
          : 0;
  if (days) d.setUTCDate(d.getUTCDate() + days);
  else {
    const months =
      frequency === "Monthly" ? 1 : frequency === "Quarterly" ? 3 : 12;
    d.setUTCMonth(d.getUTCMonth() + months + 1, 0);
    d.setUTCDate(Math.min(anchor, d.getUTCDate()));
  }
  return d.toISOString().slice(0, 10);
}
export function collect(schedule: Schedule, today: string, resuming = false) {
  const posted: Posted[] = [];
  const now = new Date().toISOString();
  while (!schedule.paused && schedule.next && schedule.next <= today) {
    const date = schedule.next;
    if (!resuming || date === today) {
      const _id = createHash("sha256")
        .update(schedule._id + "/" + date)
        .digest("hex")
        .slice(0, 24);
      posted.push({
        ...schedule.template,
        _id,
        scheduleId: schedule._id,
        householdId: schedule.householdId,
        expenseDate: date,
        createdAt: now,
        updatedAt: now,
        version: 1,
      });
    }
    const next = advance(date, schedule.frequency, schedule.anchor);
    schedule.next = schedule.until && next > schedule.until ? "" : next;
  }
  return posted;
}
export function scheduleService(store: Store, clock = day) {
  // Keep timer ticks and household changes in order in this API process.
  let tail = Promise.resolve();
  function run<T>(work: () => Promise<T>) {
    const result = tail.then(work);
    tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  function tick() {
    return run(async () => {
      const today = clock();
      for (const old of await store.list()) {
        if (old.paused || !old.next || old.next > today) continue;
        const next = { ...old, version: old.version + 1 };
        await store.commit(old, next, collect(next, today));
      }
    });
  }
  async function change(req: Request, res: Response) {
    try {
      await run(async () => {
        const { home, id } = req.params as { home: string; id?: string };
        const body = req.body;
        const today = clock();
        const old = id
          ? (await store.list(home)).find((s) => s._id === id)
          : undefined;
        if (id && (!old || old.version !== body?.version))
          return res
            .status(409)
            .json({ message: "This schedule changed. Refresh and try again." });
        if (old && req.method === "DELETE") {
          if (!(await store.commit(old, null, [])))
            throw Error("Schedule changed. Please refresh.");
          return res.status(204).end();
        }
        let next: Schedule;
        let resume = false;
        if (old && req.method === "PATCH" && typeof body.paused === "boolean") {
          resume = old.paused && !body.paused;
          next = { ...old, paused: body.paused, version: old.version + 1 };
        } else {
          if (req.method !== (old ? "PUT" : "POST")) return res.sendStatus(405);
          const { frequency, until = "", template } = body;
          const date = template.expenseDate;
          checkDate(date);
          if (until) checkDate(until);
          if (until && until < date)
            throw Error("End date must be on or after the first payment.");
          if (!frequencies.includes(frequency))
            throw Error("Choose a repeat interval.");
          if (date < today && (!old || date !== old.next))
            throw Error("Choose today or a future date for your next payment.");
          const {
            description,
            notes,
            amountCents,
            payments,
            shares,
            category,
          } = template;
          const entry = new Expense({
            description,
            notes,
            amountCents,
            payments,
            shares,
            category,
            expenseDate: date,
            householdId: home,
            kind: "expense",
            currency: "CAD",
            splitMethod: "percentage",
            createdBy: payments[0].userId,
          });
          const error = entry.validateSync();
          if (error) throw error;
          assertExpenseBalances(
            entry.amountCents,
            entry.payments,
            entry.shares,
          );
          const members = await store.members(home);
          if (
            !members ||
            entry.payments.length !== 1 ||
            (members.length &&
              [...entry.payments, ...entry.shares].some(
                (m) => !members.includes(String(m.userId)),
              ))
          )
            throw Error("Choose members of this household.");
          if (store === database) await entry.validate();
          next = {
            _id: old?._id || new Types.ObjectId().toString(),
            householdId: home,
            template: JSON.parse(JSON.stringify(entry)),
            frequency,
            anchor:
              old && date === old.next && frequency === old.frequency
                ? old.anchor
                : Number(date.slice(-2)),
            next: date,
            until,
            paused: old?.paused || false,
            version: (old?.version || 0) + 1,
          };
        }
        const posted = collect(next, today, resume);
        if (!(await store.commit(old, next, posted)))
          return res
            .status(409)
            .json({ message: "Schedule changed. Please refresh." });
        return res.status(old ? 200 : 201).json(next);
      });
    } catch (error) {
      res.status(400).json({
        message:
          error instanceof Error ? error.message : "Could not save schedule.",
      });
    }
  }
  return { change, tick, list: store.list };
}
