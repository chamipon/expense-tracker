import { collections, store } from "./finance-store";
import {
  page,
  related,
  sharedAccounts,
  financialReport,
} from "./finance-queries";
import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { connect } from "@server/db/hosted";
import User from "@server/models/user";
import Household from "@server/models/household";
import Expense from "@server/models/expense";
import { afterChange } from "@server/alerts";
import { sharesFor } from "@/lib/ledger";
import { classify, kindOf, matches, type SharedAccount } from "@/lib/finance";
import {
  accountTypes,
  visibility,
  type FinanceChange,
  type FinanceRule,
  type Row,
  day,
  privateLabel,
  merchantKey,
  ruleBatchSize,
  type RulePreview,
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

function financeChange(box: Inbox, cmd: FinanceChange) {
  const find = (id: string) => {
    const row = box.rows.find((r) => r.id === id);
    check(row, "Transaction not found.");
    return row;
  };
  if ("settings" in cmd) {
    const { id, type, visibility: scope } = cmd.settings;
    const name = text(cmd.settings.name, 60);
    check(
      privateLabel(name) === name && !/\d{8,}/.test(name),
      "Leave account numbers out of the name.",
    );
    check(accountTypes.includes(type) && visibility.includes(scope));
    const existing = box.accounts.find((a) => a.id === id);
    check(id === "" || existing);
    check(
      !box.accounts.some(
        (a) => a.id !== id && a.name.toLowerCase() === name.toLowerCase(),
      ),
      "Account name already in use.",
    );
    if (existing) Object.assign(existing, { name, type, visibility: scope });
    else
      box.accounts.unshift({ id: randomUUID(), name, type, visibility: scope });
  } else if ("transaction" in cmd) {
    const t = cmd.transaction;
    const { date, cents, kind, account } = t;
    const merchant = privateLabel(text(t.merchant));
    check(box.accounts.some((a) => a.id === account));
    check(
      typeof date === "string" &&
        date &&
        day(date, "ymd") === date &&
        Number.isSafeInteger(cents) &&
        cents &&
        Math.abs(cents) <= 99999999999,
    );
    check(
      (cents > 0
        ? ["Expense", "Transfer"]
        : ["Income", "Credit", "Refund", "Transfer"]
      ).includes(kind),
    );
    const old = t.id ? find(t.id) : undefined;
    if (old) {
      check(!old.counterpart, "Unpair this transfer first.");
      if (!old.manual || old.expense)
        check(
          old.account === account &&
            old.date === date &&
            old.cents === cents &&
            old.merchant === merchant,
          "Original transaction details are locked.",
        );
      if (old.expense)
        check(
          kind === (cents > 0 ? "Expense" : "Refund"),
          "Unlink the household expense first.",
        );
    }
    check(Array.isArray(t.allocations) && t.allocations.length <= 30);
    const allocations = t.allocations.map((a) => {
      check(
        Number.isSafeInteger(a.cents) &&
          a.cents > 0 &&
          a.cents <= Math.abs(cents),
      );
      return { category: text(a.category, 100), cents: a.cents };
    });
    check(
      allocations.reduce((sum, a) => sum + a.cents, 0) ===
        (kind === "Transfer" || kind === "Credit" ? 0 : Math.abs(cents)),
      "Categories must add up to the full transaction.",
    );
    const incoming = cents < 0;
    if (cmd.remember) {
      const match = merchantKey(merchant);
      check(
        match && allocations.length === 1,
        "Choose one category for this merchant rule.",
      );
      box.financeRules = [
        { match, incoming, kind, category: allocations[0].category },
        ...(box.financeRules ?? []).filter(
          (r) => r.match !== match || r.incoming !== incoming,
        ),
      ];
    }
    const row: Row = old ?? {
      id: randomUUID(),
      manual: true,
      account,
      date,
      cents,
      merchant,
      state: "excluded",
    };
    Object.assign(row, { account, date, cents, merchant, kind, allocations });
    if (
      kind === "Transfer" ||
      kind === "Income" ||
      (cmd.personal && row.state === "pending")
    )
      row.state = "excluded";
    if (!old) box.rows.push(row);
  } else if ("pair" in cmd) {
    const first = find(cmd.pair),
      second = find(cmd.other);
    check(
      matches(first, second),
      "Choose opposite amounts on different accounts within seven days.",
    );
    for (const row of [first, second]) {
      row.counterpart = row === first ? second.id : first.id;
      row.kind = "Transfer";
      row.state = "excluded";
      delete row.allocations;
    }
  } else if ("unpair" in cmd) {
    const row = find(cmd.unpair);
    check(row.counterpart);
    const other = find(row.counterpart);
    check(other.counterpart === row.id);
    delete other.counterpart;
    delete row.counterpart;
  } else if ("deleteManual" in cmd) {
    const row = find(cmd.deleteManual);
    check(
      row.manual && !row.expense && !row.counterpart,
      "Remove links first.",
    );
    box.rows = box.rows.filter((r) => r !== row);
  } else if ("forget" in cmd) {
    box.financeRules = box.financeRules?.filter(
      (r) => r.match !== cmd.forget || r.incoming !== cmd.incoming,
    );
  } else check(false);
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
    const db = mongoose.connection.db!;
    const params = new URL(request.url).searchParams;
    const month = params.get("month") ?? "";
    check(!month || /^\d{4}-(0[1-9]|1[0-2])$/.test(month), "Invalid month.");
    const state = await collections(db).state.findOne(
      { owner },
      { projection: { _id: 1 } },
    );
    if (
      !state &&
      (await db
        .collection("statement_inboxes")
        .findOne({ _id: user._id }, { projection: { _id: 1 } }))
    )
      return Response.json(
        { message: "Your transactions are being migrated. Reload shortly." },
        { status: 503 },
      );
    const session = await mongoose.startSession();
    try {
      const api = store(db, owner, session);
      if (request.method === "GET") {
        const result = await session.withTransaction(
          async () => {
            if (params.has("report")) {
              check(month && month >= "1002-01", "Select a month.");
              return financialReport(
                db,
                session,
                owner,
                home.members.map((m) => String(m.userId)),
                month,
                params.get("scope") ?? "",
              );
            }
            if (params.has("shared")) {
              const accounts: SharedAccount[] = [];
              for (const m of home.members) {
                if (String(m.userId) !== owner)
                  accounts.push(
                    ...(await sharedAccounts(
                      db,
                      String(m.userId),
                      session,
                      month,
                    )),
                  );
              }
              return accounts;
            }
            if (params.has("related"))
              return related(db, owner, session, params.get("related")!);
            return page(db, owner, session, month, params.get("expense"));
          },
          { readConcern: { level: "snapshot" } },
        );
        return Response.json(result, {
          headers: { "Cache-Control": "private, no-store" },
        });
      }
      if (request.method !== "POST") return new Response(null, { status: 405 });
      check(
        request.headers.get("content-type")?.startsWith("application/json"),
      );
      const cmd: Change & { revision: number } = await request.json();
      check(cmd && Number.isInteger(cmd.revision));
      check(month, "Reload Hearth for the updated finance workspace.");
      check(
        !params.has("preview") || ("account" in cmd && !("finance" in cmd)),
      );
      let changed = false;
      const next = await session.withTransaction(
        async () => {
          changed = false;
          const box = await api.metadata();
          check(
            cmd.revision === box.revision,
            "Your inbox changed. Reload before continuing.",
          );
          if ("finance" in cmd && "applyRule" in cmd.finance) {
            const input = cmd.finance;
            const rules = (box.financeRules ?? []).filter(
              (r) =>
                input.applyRule === null ||
                (r.match === input.applyRule && r.incoming === input.incoming),
            );
            check(rules.length, "Saved rule not found. Reload and try again.");
            const lookup = new Map(
              rules.map((r) => [r.incoming + ":" + r.match, r]),
            );
            const groups = new Map<FinanceRule, string[]>();
            const ids = input.ids;
            check(
              input.before === undefined ||
                (!ids && Number.isSafeInteger(input.before)),
            );
            if (ids !== undefined) {
              check(
                Array.isArray(ids) &&
                  ids.length > 0 &&
                  ids.every((id) => typeof id === "string") &&
                  new Set(ids).size === ids.length,
                "Choose transactions from the preview.",
              );
            }
            const { rows } = collections(db);
            // Recheck eligibility inside the same snapshot as the write. Never
            // accept a category, amount or owner from the preview client.
            const candidates = rows
              .find(
                {
                  owner,
                  manual: { $ne: true },
                  expense: { $exists: false },
                  counterpart: { $exists: false },
                  state: { $in: ["pending", "excluded"] },
                  "allocations.0": { $exists: false },
                  $or: [
                    { kind: { $exists: false } },
                    { cents: { $lt: 0 }, kind: "Credit" },
                    { cents: { $gt: 0 }, kind: "Expense" },
                  ],
                  ...(input.before !== undefined
                    ? { ordinal: { $lt: input.before } }
                    : {}),
                  ...(ids ? { id: { $in: ids } } : {}),
                },
                {
                  session,
                  projection: {
                    _id: 0,
                    ordinal: 1,
                    id: 1,
                    date: 1,
                    merchant: 1,
                    account: 1,
                    cents: 1,
                  },
                },
              )
              .sort({ ordinal: -1 });
            const matches: RulePreview["matches"] = [];
            let beforeOrdinal: number | undefined;
            for await (const row of candidates) {
              const rule = lookup.get(
                (row.cents < 0) + ":" + merchantKey(row.merchant),
              );
              if (!rule) continue;
              if (!ids && matches.length === ruleBatchSize)
                return { matches, more: true, before: beforeOrdinal };
              beforeOrdinal = row.ordinal;
              matches.push({
                id: row.id,
                account: row.account,
                merchant: row.merchant,
                date: row.date,
                cents: row.cents,
                kind: rule.kind,
                category: rule.category,
              });
              if (ids) {
                const group = groups.get(rule) ?? [];
                group.push(row.id);
                groups.set(rule, group);
              }
            }
            if (!ids) return { matches, more: false };
            check(
              matches.length === ids.length,
              "Some transactions no longer match. Review the rule again.",
            );
            const result = await rows.bulkWrite(
              Array.from(groups, ([rule, group]) => ({
                updateMany: {
                  filter: { owner, id: { $in: group } },
                  update: [
                    {
                      $set: {
                        kind: rule.kind,
                        allocations: [
                          {
                            category: { $literal: rule.category },
                            cents: { $abs: "$cents" },
                          },
                        ],
                        ...(rule.kind === "Income"
                          ? { state: "excluded" }
                          : {}),
                      },
                    },
                  ],
                },
              })),
              { session },
            );
            check(
              result.modifiedCount === ids.length,
              "Could not update all selected transactions.",
            );
            const before = structuredClone(box);
            box.revision++;
            await api.write(before, box);
            return page(db, owner, session, month);
          }
          box.rows = await api.affected(cmd);
          const before = structuredClone(box);
          if ("finance" in cmd) financeChange(box, cmd.finance);
          else if ("account" in cmd) {
            const name = text(cmd.account.name, 60);
            check(
              privateLabel(name) === name,
              "Leave account numbers out of the name.",
            );
            check(
              !/\d{8,}/.test(name),
              "Leave account numbers out of the name.",
            );
            const id = cmd.account.id ? text(cmd.account.id, 50) : randomUUID();
            check(!cmd.account.id || box.accounts.some((a) => a.id === id));
            check(
              !box.accounts.some(
                (a) =>
                  a.name.toLowerCase() === name.toLowerCase() && a.id !== id,
              ),
              "Choose the existing account or a different name.",
            );
            const prior = box.accounts.find((a) => a.id === id);
            check(cmd.account.mapping || (prior && cmd.lines?.length === 0));
            const type = prior?.type ?? cmd.account.type ?? "Chequing";
            check(accountTypes.includes(type));
            box.accounts = [
              {
                ...prior,
                id,
                name,
                type,
                mapping: cmd.account.mapping
                  ? mapping(cmd.account.mapping)
                  : prior?.mapping,
              },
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
            const fresh = unseen(lines, box.rows, id);
            if (params.has("preview")) {
              const keep = new Set(fresh);
              return lines.flatMap((l, i) => (keep.has(l) ? [i] : []));
            }
            for (const line of fresh) {
              const exclude = ruleFor(line, box.rules)?.action === "exclude";
              const rule = classify(line, box);
              box.rows.push({
                ...line,
                ...(rule
                  ? {
                      kind: rule.kind,
                      allocations: [
                        {
                          category: rule.category,
                          cents: Math.abs(line.cents),
                        },
                      ],
                    }
                  : {}),
                id: randomUUID(),
                account: id,
                state:
                  exclude || rule?.kind === "Income" ? "excluded" : "pending",
              });
            }
          } else if ("removeAccount" in cmd) {
            check(
              !box.rows.some(
                (r) => r.account === cmd.removeAccount && r.counterpart,
              ),
              "Unpair transfers before deleting this account.",
            );
            box.accounts = box.accounts.filter(
              (a) => a.id !== cmd.removeAccount,
            );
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
                check(
                  !row.counterpart &&
                    row.kind !== "Income" &&
                    row.kind !== "Transfer",
                  "Change the transaction type in Finances first.",
                );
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
              check(
                !row.counterpart &&
                  kindOf(row) !== "Transfer" &&
                  kindOf(row) !== "Income",
                "Change the financial classification first.",
              );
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
                  row.kind = "Refund";
                  changed = true;
                }
                row.expense = d.expense;
                row.version = e.version;
              }
              row.shared = cents;
            }
          }
          box.revision++;
          const added = await api.write(before, box);
          let target = month;
          if ("account" in cmd && added.length) {
            const pending = added.filter((r) => r.state === "pending");
            const selected =
              params.has("inbox") && pending.length ? pending : added;
            target = selected
              .map((r) => r.date.slice(0, 7))
              .sort()
              .at(-1)!;
          } else if ("finance" in cmd && "transaction" in cmd.finance) {
            target = cmd.finance.transaction.date.slice(0, 7);
          }
          const result = await page(db, owner, session, target);
          if ("account" in cmd) result.imported = added.length;
          return result;
        },
        { readConcern: { level: "snapshot" } },
      );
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
