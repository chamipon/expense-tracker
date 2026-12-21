import type { mongo } from "mongoose";
import type {
  Account,
  Change,
  FinanceRule,
  Inbox,
  Row,
  Rule,
} from "../lib/imports";
import { isDeepStrictEqual } from "node:util";

type Ordered = { owner: string; ordinal: number };
type StoredRow = Row & Ordered;
type StoredRule = (Rule | FinanceRule) & Ordered & { key: string };
type State = {
  owner: string;
  revision: number;
  sequence: number;
  sourceRevision?: number;
};

export function collections(db: mongo.Db) {
  return {
    accounts: db.collection<Account & Ordered>("financial_accounts"),
    rows: db.collection<StoredRow>("financial_transactions"),
    rules: db.collection<StoredRule>("merchant_rules"),
    state: db.collection<State>("finance_state"),
  };
}
export async function ensureIndexes(db: mongo.Db) {
  const { accounts, rows, rules, state } = collections(db);
  await state.createIndex({ owner: 1 }, { unique: true });
  await accounts.createIndex({ owner: 1, id: 1 }, { unique: true });
  await rows.createIndex({ owner: 1, id: 1 }, { unique: true });
  await rows.createIndex({ owner: 1, date: 1 });
  await rows.createIndex({ owner: 1, account: 1, date: 1 });
  await rows.createIndex({ owner: 1, expense: 1, state: 1 });
  await rows.createIndex({ owner: 1, counterpart: 1 });
  await rules.createIndex({ owner: 1, key: 1 }, { unique: true });
}
const projection = { _id: 0, owner: 0, ordinal: 0 };
export function monthRange(month: string) {
  return { $gte: month + "-01", $lt: month + "-32" };
}
export function store(
  db: mongo.Db,
  owner: string,
  session: mongo.ClientSession,
) {
  const { accounts, rows, rules, state } = collections(db);
  const options = { session };
  async function readRows(filter: mongo.Filter<StoredRow>): Promise<Row[]> {
    return rows
      .find({ ...filter, owner }, { session, projection })
      .sort({ ordinal: 1 })
      .toArray();
  }
  async function metadata(): Promise<Inbox> {
    const info = await state.findOne({ owner }, options);
    const list = await accounts
      .find({ owner }, { session, projection })
      .sort({ ordinal: 1 })
      .toArray();
    const saved = await rules
      .find({ owner }, { session, projection: { ...projection, key: 0 } })
      .sort({ ordinal: 1 })
      .toArray();
    const split: Rule[] = [],
      finance: FinanceRule[] = [];
    for (const r of saved) {
      if ("incoming" in r) finance.push(r);
      else split.push(r);
    }
    return {
      revision: info?.revision ?? 0,
      accounts: list,
      rows: [],
      rules: split,
      financeRules: finance,
    };
  }
  // Fetch only records participating in this command, including refund chains
  // and candidate links outside the currently displayed month.
  async function affected(cmd: Change): Promise<Row[]> {
    if ("account" in cmd) {
      if (
        !cmd.account?.id ||
        !Array.isArray(cmd.lines) ||
        cmd.lines.length > 3000
      )
        return [];
      return readRows({
        account: String(cmd.account.id),
        date: { $in: [...new Set(cmd.lines.map((l) => String(l.date)))] },
      });
    }
    if ("removeAccount" in cmd) {
      if (typeof cmd.removeAccount !== "string") throw Error("Invalid account");
      return readRows({
        account: cmd.removeAccount,
        counterpart: { $type: "string" },
      });
    }
    if ("finance" in cmd) {
      const f = cmd.finance;
      if ("pair" in f)
        return readRows({ id: { $in: [String(f.pair), String(f.other)] } });
      if ("unpair" in f)
        return readRows({
          $or: [{ id: String(f.unpair) }, { counterpart: String(f.unpair) }],
        });
      if ("deleteManual" in f) return readRows({ id: String(f.deleteManual) });
      if ("transaction" in f && f.transaction.id)
        return readRows({ id: String(f.transaction.id) });
    }
    if (
      "decisions" in cmd &&
      Array.isArray(cmd.decisions) &&
      cmd.decisions.length <= 30
    ) {
      const selected = await readRows({
        id: { $in: cmd.decisions.map((d) => String(d.id)) },
      });
      const expenses = [
        ...selected.map((r) => r.expense),
        ...cmd.decisions.map((d) => d.expense),
      ].filter((id): id is string => typeof id === "string");
      if (!expenses.length) return selected;
      return [
        ...selected,
        ...(await readRows({
          expense: { $in: expenses },
          id: { $nin: selected.map((r) => r.id) },
        })),
      ];
    }
    return [];
  }
  async function write(before: Inbox, after: Inbox, sourceRevision?: number) {
    const migrating = sourceRevision !== undefined;
    const previous = new Map(before.rows.map((r) => [r.id, r]));
    const added = after.rows.filter((r) => !previous.has(r.id));
    const info = await state.findOneAndUpdate(
      { owner, revision: before.revision },
      {
        $set: {
          revision: after.revision,
          ...(migrating ? { sourceRevision } : {}),
        },
        $inc: { sequence: added.length },
      },
      { session, upsert: before.revision === 0, returnDocument: "after" },
    );
    if (!info) throw Error("Concurrent finance update");
    // Ordinals preserve import order. Accounts and rules are prepended on edits.
    const priorAccounts = new Map(before.accounts.map((a) => [a.id, a]));
    for (const [i, a] of after.accounts.entries()) {
      const prior = priorAccounts.get(a.id);
      if (
        !prior ||
        !isDeepStrictEqual(prior, a) ||
        (i === 0 && before.accounts[0]?.id !== a.id)
      )
        await accounts.replaceOne(
          { owner, id: a.id },
          { ...a, owner, ordinal: migrating ? i : -after.revision },
          { session, upsert: true },
        );
      priorAccounts.delete(a.id);
    }
    for (const id of priorAccounts.keys()) {
      await rows.deleteMany({ owner, account: id }, options);
      await accounts.deleteOne({ owner, id }, options);
    }
    const key = (r: Rule | FinanceRule) =>
      JSON.stringify(["incoming" in r ? r.incoming : "split", r.match]);
    const priorRules = new Map(
      [...before.rules, ...(before.financeRules ?? [])].map((r) => [key(r), r]),
    );
    for (const [i, r] of [
      ...after.rules,
      ...(after.financeRules ?? []),
    ].entries()) {
      const k = key(r);
      const oldFirst =
        "incoming" in r ? before.financeRules?.[0] : before.rules[0];
      if (
        !isDeepStrictEqual(priorRules.get(k), r) ||
        ((r === after.rules[0] || r === after.financeRules?.[0]) &&
          oldFirst &&
          key(oldFirst) !== k)
      )
        await rules.replaceOne(
          { owner, key: k },
          { ...r, owner, key: k, ordinal: migrating ? i : -after.revision },
          { session, upsert: true },
        );
      priorRules.delete(k);
    }
    for (const k of priorRules.keys())
      await rules.deleteOne({ owner, key: k }, options);
    if (added.length)
      await rows.insertMany(
        added.map((r, i) => ({
          ...r,
          owner,
          ordinal: info.sequence - added.length + i,
        })),
        options,
      );
    for (const row of after.rows) {
      const prior = previous.get(row.id);
      if (prior && !isDeepStrictEqual(prior, row)) {
        const fields = Object.keys(prior).filter((k) => !(k in row));
        await rows.updateOne(
          { owner, id: row.id },
          {
            $set: row,
            ...(fields.length
              ? { $unset: Object.fromEntries(fields.map((k) => [k, ""])) }
              : {}),
          },
          options,
        );
      }
      previous.delete(row.id);
    }
    for (const id of previous.keys())
      await rows.deleteOne({ owner, id }, options);
    return added;
  }
  return { metadata, readRows, affected, write };
}
