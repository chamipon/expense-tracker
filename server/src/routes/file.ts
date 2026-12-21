import { evaluate, settings, type AlertState, type Entry } from "../alerts";
import { scheduleRouter, type Schedule } from "./schedules";
import { Router } from "express";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import User from "../models/user";
import Household, { checkSettings } from "../models/household";
import Expense, { assertExpenseBalances } from "../models/expense";

type Row = {
  _id: string;
  version?: number;
  householdId?: string;
  isDeleted?: boolean;
  alerts?: AlertState;
};
type Store = Record<"users" | "households" | "expenses", Row[]> & {
  schedules?: Schedule[];
};

// Single-process development store. Each change replaces the file atomically.
export function fileRouter(clock?: () => string) {
  const file = resolve(process.env.LEDGER_FILE || "household.local.json");
  let data: Store = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : { users: [], households: [], expenses: [] };
  function persist(updated: Store) {
    if (updated.expenses !== data.expenses) {
      updated.households = updated.households.map((h) =>
        h.alerts
          ? {
              ...h,
              alerts: evaluate(
                h._id,
                updated.expenses as (Row & Entry)[],
                h.alerts,
              ),
            }
          : h,
      );
    }
    writeFileSync(file + ".tmp", JSON.stringify(updated), { mode: 0o600 });
    renameSync(file + ".tmp", file);
    data = updated;
  }
  const schedules = scheduleRouter(
    {
      async list(home) {
        return (data.schedules || []).filter(
          (s) => !home || s.householdId === home,
        );
      },
      async members(id) {
        const home = data.households.find((h) => h._id === id) as Row & {
          members?: { userId: string }[];
        };
        if (!home) return;
        return home.members?.length
          ? home.members.map((m) => m.userId)
          : data.users.map((u) => u._id);
      },
      async commit(old, next, posted) {
        const rows = data.schedules || [];
        if (
          old &&
          !rows.some((s) => s._id === old._id && s.version === old.version)
        )
          return false;
        const schedules = rows.filter((s) => s._id !== old?._id);
        if (next) schedules.push(next);
        const ids = new Set(data.expenses.map((e) => e._id));
        persist({
          ...data,
          schedules,
          expenses: [
            ...data.expenses,
            ...posted.filter((p) => !ids.has(p._id)),
          ],
        });
        return true;
      },
    },
    clock,
  );
  const router = Router();
  router.use("/schedules", schedules.router);
  router.patch("/households/:id/alerts", (req, res) => {
    try {
      const h = data.households.find((row) => row._id === req.params.id);
      if (!h) return res.status(404).json({ message: "Household not found." });
      const alerts = evaluate(
        h._id,
        data.expenses as (Row & Entry)[],
        h.alerts,
        settings(req.body),
      );
      persist({
        ...data,
        households: data.households.map((row) =>
          row === h ? { ...row, alerts } : row,
        ),
      });
      return res.json(alerts);
    } catch (error) {
      return res
        .status(400)
        .json({
          message:
            error instanceof Error ? error.message : "Could not save alerts.",
        });
    }
  });
  router.get("/health", (_, res) => {
    res.json({ status: "healthy", storage: "file" });
  });
  for (const table of ["users", "households", "expenses"] as const) {
    const path = "/" + table;
    router.get(path, (_, res) => {
      res.json(data[table].filter((row) => !row.isDeleted));
    });
    router.get(path + "/:id", (req, res) => {
      if (table === "expenses")
        return res.json(
          data.expenses.filter(
            (row) => !row.isDeleted && row.householdId === req.params.id,
          ),
        );
      const item = data[table].find((row) => row._id === req.params.id);
      return item
        ? res.json(item)
        : res.status(404).json({ message: "Record not found" });
    });
    router.all([path, path + "/:id"], (req, res) => {
      try {
        const id = req.params.id;
        const rows = data[table];
        const old = rows.find((row) => row._id === id && !row.isDeleted);
        const deleting = req.method === "DELETE" && table === "expenses";
        if (!(
          (req.method === "POST" && !id) ||
          (id && (req.method === "PUT" || deleting))
        ))
          return res.sendStatus(405);
        if (id && !old)
          return res.status(404).json({ message: "Record not found" });
        if (
          old &&
          table === "expenses" &&
          !deleting &&
          old.version !== req.body.version
        )
          return res
            .status(409)
            .json({ message: "Expense changed. Refresh and try again." });
        const now = new Date();
        const fields = { ...old, ...req.body, _id: id };
        const known = (userId: unknown) =>
          data.users.some((u) => u._id === String(userId));
        function makeDocument() {
          if (table === "users")
            return new User({ _id: id, name: req.body.name });
          if (table === "households") {
            const home = new Household({
              ...checkSettings(fields),
              _id: id,
              alerts: old?.alerts,
            });
            if (home.members.some((m) => !known(m.userId)))
              throw Error("Unknown household member.");
            return home;
          }
          const entry = new Expense({
            ...fields,
            version: (old?.version || 0) + 1,
            createdAt: old ? fields.createdAt : now,
            updatedAt: now,
            isDeleted: false,
          });
          assertExpenseBalances(
            entry.amountCents,
            entry.payments,
            entry.shares,
          );
          if (
            !data.households.some((h) => h._id === String(entry.householdId)) ||
            [...entry.shares, ...entry.payments].some((m) => !known(m.userId))
          )
            throw Error("Unknown household or member.");
          return entry;
        }
        const doc = deleting ? null : makeDocument();
        const error = doc?.validateSync();
        if (error) throw error;
        const row = doc
          ? JSON.parse(JSON.stringify(doc))
          : { ...old, isDeleted: true, deletedAt: now };
        const updated = {
          ...data,
          [table]: old
            ? rows.map((r) => (r === old ? row : r))
            : [...rows, row],
        };
        persist(updated);
        return deleting
          ? res.status(204).end()
          : res.status(old ? 200 : 201).json(row);
      } catch (error) {
        return res.status(400).json({
          message: error instanceof Error ? error.message : "Cannot save.",
        });
      }
    });
  }
  return Object.assign(router, { tick: schedules.tick });
}
