import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connect } from "@server/db/hosted";
import User from "@server/models/user";
import Household from "@server/models/household";
import Expense from "@server/models/expense";
import { afterChange } from "@server/alerts";
import { sharesFor } from "@/lib/ledger";
import {
  day,
  empty,
  privateLabel,
  merchantKey,
  unseen,
  ruleFor,
  type Inbox,
  type Change,
  type Mapping,
  type Rule,
} from "@/lib/imports";

class Invalid extends Error {}
function check(
  condition: unknown,
  message = "Check your statement settings.",
): asserts condition {
  if (!condition) throw new Invalid(message);
}
function text(s: unknown, max = 200) {
  check(typeof s === "string" && s.trim() && s.length <= max);
  return s.trim();
}
function percent(n: unknown) {
  check(
    typeof n === "number" &&
      Number.isFinite(n) &&
      n >= 0 &&
      n <= 100 &&
      Number(n.toFixed(2)) === n,
  );
  return n;
}
function mapping(m: Mapping): Mapping {
  check(
    m &&
      ["positive", "negative", "columns"].includes(m.mode) &&
      ["ymd", "mdy", "dmy"].includes(m.format) &&
      [",", ";", "\t"].includes(m.delimiter) &&
      [".", ","].includes(m.decimal),
  );
  check(
    Array.isArray(m.labels) &&
      m.labels.length <= 150 &&
      m.labels.every((x) => typeof x === "string" && x.length <= 200),
  );
  const cols = [
    m.date,
    m.description,
    m.amount,
    ...(m.mode === "columns" ? [m.credit] : []),
  ];
  check(
    cols.every((i) => Number.isInteger(i) && i >= 0 && i < 150) &&
      new Set(cols).size === cols.length,
  );
  return {
    date: m.date,
    description: m.description,
    amount: m.amount,
    credit: m.mode === "columns" ? m.credit : -1,
    header: !!m.header,
    format: m.format,
    delimiter: m.delimiter,
    decimal: m.decimal,
    mode: m.mode,
    labels: m.labels.map(privateLabel),
  };
}
function saveRule(box: Inbox, r: Rule) {
  const match = merchantKey(text(r.match));
  check(
    match && ["share", "exclude", "review", "recurring"].includes(r.action),
  );
  box.rules = [
    {
      match,
      action: r.action,
      category: text(r.category, 100),
      percent: percent(r.percent),
      title: text(r.title),
    },
    ...box.rules.filter((x) => x.match !== match),
  ];
}

export async function statements(subject: string, request: Request) {
  try {
    await connect();
    const user = await User.findOne({ googleId: subject }).select("_id").lean();
    if (!user) return new Response(null, { status: 403 });
    const owner = String(user._id);
    const home = await Household.findOne({
      accountHome: true,
      "members.userId": user._id,
    }).lean();
    if (!home) return new Response(null, { status: 403 });
    const collection =
      mongoose.connection.db!.collection<Inbox>("statement_inboxes");
    const filter = { _id: user._id };
    const read = async (session?: mongoose.ClientSession): Promise<Inbox> =>
      (await collection.findOne(filter, { projection: { _id: 0 }, session })) ??
      structuredClone(empty);
    if (request.method === "GET") return Response.json(await read());
    if (request.method !== "POST") return new Response(null, { status: 405 });
    check(request.headers.get("content-type")?.startsWith("application/json"));
    const cmd: Change & { revision: number } = await request.json();
    check(cmd && Number.isInteger(cmd.revision));
    const session = await mongoose.startSession();
    let changed = false;
    try {
      const next = await session.withTransaction(async () => {
        const box = await read(session);
        check(
          cmd.revision === box.revision,
          "Your inbox changed. Reload before continuing.",
        );
        if ("account" in cmd) {
          const name = text(cmd.account.name, 60);
          check(
            privateLabel(name) === name,
            "Use a nickname without your account number.",
          );
          check(
            !/\d{8,}/.test(name),
            "Use a nickname without your account number.",
          );
          const id = cmd.account.id ? text(cmd.account.id, 50) : randomUUID();
          check(!cmd.account.id || box.accounts.some((a) => a.id === id));
          check(
            !box.accounts.some(
              (a) => a.name.toLowerCase() === name.toLowerCase() && a.id !== id,
            ),
            "Choose the existing account or a different name.",
          );
          box.accounts = [
            { id, name, mapping: mapping(cmd.account.mapping) },
            ...box.accounts.filter((a) => a.id !== id),
          ];
          check(Array.isArray(cmd.lines) && cmd.lines.length <= 3000);
          const lines = cmd.lines.map((l) => {
            check(
              typeof l.date === "string" &&
                l.date &&
                day(l.date, "ymd") === l.date &&
                Number.isSafeInteger(l.cents) &&
                l.cents &&
                Math.abs(l.cents) <= 99999999999,
            );
            return {
              date: l.date,
              merchant: privateLabel(text(l.merchant)),
              cents: l.cents,
            };
          });
          for (const line of unseen(lines, box.rows, id)) {
            const exclude = ruleFor(line, box.rules)?.action === "exclude";
            box.rows.push({
              ...line,
              id: randomUUID(),
              account: id,
              state: exclude ? "excluded" : "pending",
            });
          }
        } else if ("removeAccount" in cmd) {
          box.accounts = box.accounts.filter((a) => a.id !== cmd.removeAccount);
          box.rows = box.rows.filter((r) => r.account !== cmd.removeAccount);
        } else if ("removeRule" in cmd) {
          box.rules = box.rules.filter((r) => r.match !== cmd.removeRule);
        } else {
          check(Array.isArray(cmd.decisions) && cmd.decisions.length <= 30);
          if (cmd.rule) saveRule(box, cmd.rule);
          for (const d of cmd.decisions) {
            const row = box.rows.find((r) => r.id === d.id);
            check(row, "Transaction not found.");
            if (d.action === "undo") {
              if (row.state === "refund") {
                const e = await Expense.findOne({
                  _id: row.expense,
                  householdId: home._id,
                  version: row.version,
                }).session(session);
                check(
                  e &&
                    row.original &&
                    row.shared &&
                    String(e.payments[0]?.userId) === owner &&
                    (e.isDeleted
                      ? row.original === row.shared
                      : e.amountCents + row.shared === row.original),
                  "The purchase changed. Undo newer refunds first or review the expense.",
                );
                if (e.isDeleted) {
                  e.isDeleted = false;
                  e.deletedAt = undefined;
                  e.deletedBy = undefined;
                } else {
                  const split = Object.fromEntries(
                    e.shares.map((s) => [String(s.userId), s.percent!]),
                  );
                  e.set({
                    amountCents: row.original,
                    payments: [{ userId: owner, amountCents: row.original }],
                    shares: sharesFor(row.original, owner, split),
                  });
                }
                e.version++;
                await e.save({ session });
                const prior = box.rows.find(
                  (r) =>
                    r.state === "refund" &&
                    r.expense === row.expense &&
                    r.version === row.version! - 1,
                );
                if (prior) prior.version = e.version;
                delete row.original;
                changed = true;
              }
              row.state = "pending";
              delete row.expense;
              delete row.shared;
              delete row.version;
              continue;
            }
            check(
              row.state === "pending",
              "This transaction has already been reviewed.",
            );
            if (d.action === "exclude") {
              row.state = "excluded";
              continue;
            }
            const cents = d.shared ?? Math.abs(row.cents);
            check(
              Number.isSafeInteger(cents) &&
                cents > 0 &&
                cents <= Math.abs(row.cents),
              "Check the shared amount.",
            );
            if (d.action === "share") {
              check(row.cents > 0);
              const mine = percent(d.percent);
              check(
                home.members.length === 2 || mine === 100,
                "Refresh to check your household split.",
              );
              const split = Object.fromEntries(
                home.members.map((m) => [
                  String(m.userId),
                  String(m.userId) === owner
                    ? mine
                    : Number((100 - mine).toFixed(2)),
                ]),
              );
              const e = new Expense({
                householdId: home._id,
                description: text(d.title),
                category: text(d.category, 100),
                currency: "CAD",
                amountCents: cents,
                payments: [{ userId: owner, amountCents: cents }],
                shares: sharesFor(cents, owner, split),
                splitMethod: "percentage",
                createdBy: owner,
                expenseDate: row.date,
              });
              await e.save({ session });
              row.state = "posted";
              row.expense = String(e._id);
              row.version = e.version;
              changed = true;
            } else {
              check(
                d.expense &&
                  mongoose.isObjectIdOrHexString(d.expense) &&
                  Number.isSafeInteger(d.version),
              );
              const e = await Expense.findOne({
                _id: d.expense,
                householdId: home._id,
                kind: { $ne: "settlement" },
                isDeleted: false,
                currency: "CAD",
                version: d.version,
              }).session(session);
              check(
                e &&
                  e.payments.length === 1 &&
                  String(e.payments[0].userId) === owner,
                "Expense changed. Refresh and review it again.",
              );
              if (d.action === "link") {
                check(
                  row.cents > 0 &&
                    cents === e.amountCents &&
                    !box.rows.some(
                      (r) => r.expense === d.expense && r.state !== "refund",
                    ),
                  "Check the amount or unlink the previous transaction.",
                );
                row.state = "linked";
              } else {
                check(
                  d.action === "refund" &&
                    row.cents < 0 &&
                    cents <= e.amountCents,
                  "Choose a purchase covering the refund.",
                );
                row.original = e.amountCents;
                const net = e.amountCents - cents;
                if (!net) {
                  e.isDeleted = true;
                  e.deletedAt = new Date();
                  e.deletedBy = user._id;
                } else {
                  check(
                    e.shares.every((s) => s.percent !== undefined),
                    "This purchase needs a percentage split.",
                  );
                  const split = Object.fromEntries(
                    e.shares.map((s) => [String(s.userId), s.percent!]),
                  );
                  e.set({
                    amountCents: net,
                    payments: [{ userId: owner, amountCents: net }],
                    shares: sharesFor(net, owner, split),
                  });
                }
                e.version++;
                await e.save({ session });
                row.state = "refund";
                changed = true;
              }
              row.expense = d.expense;
              row.version = e.version;
            }
            row.shared = cents;
          }
        }
        box.revision++;
        check(
          Buffer.byteLength(JSON.stringify(box)) < 3500000,
          "Inbox full. Remove an old account before importing more.",
        );
        await collection.replaceOne(filter, box, { session, upsert: true });
        return box;
      });
      if (changed) await afterChange(home._id);
      return Response.json(next);
    } finally {
      await session.endSession();
    }
  } catch (e) {
    return Response.json(
      {
        message:
          e instanceof Invalid
            ? e.message
            : "Could not save the inbox. Refresh and try again.",
      },
      { status: e instanceof Invalid ? 400 : 503 },
    );
  }
}
