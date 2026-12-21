import type { mongo } from "mongoose";
import type { Inbox, Row } from "@/lib/imports";
import { kindOf, type SharedAccount, type Totals } from "@/lib/finance";
import { collections, monthRange, store } from "./finance-store";

export async function page(
  db: mongo.Db,
  owner: string,
  session: mongo.ClientSession,
  month: string,
  expense?: string | null,
) {
  const api = store(db, owner, session);
  const box = await api.metadata();
  const { rows } = collections(db);
  box.month = month;
  if (expense) box.rows = await api.readRows({ expense });
  else if (month) box.rows = await api.readRows({ date: monthRange(month) });
  box.months = await rows
    .aggregate<NonNullable<Inbox["months"]>[number]>(
      [
        { $match: { owner } },
        {
          $group: {
            _id: {
              account: "$account",
              month: { $substrBytes: ["$date", 0, 7] },
            },
            pending: {
              $sum: { $cond: [{ $eq: ["$state", "pending"] }, 1, 0] },
            },
          },
        },
        {
          $project: {
            _id: 0,
            month: "$_id.month",
            account: "$_id.account",
            pending: 1,
          },
        },
      ],
      { session },
    )
    .toArray();
  if (month) {
    box.blocked = (await rows.distinct(
      "expense",
      { owner, expense: { $type: "string" }, state: { $ne: "refund" } },
      { session },
    )) as string[];
    box.categories = (await rows.distinct(
      "allocations.category",
      { owner },
      { session },
    )) as string[];
  }
  return box;
}

// Only account owners can query candidate transfers. Matching is independent
// of the visible month, including a statement that crosses the year boundary.
export async function related(
  db: mongo.Db,
  owner: string,
  session: mongo.ClientSession,
  id: string,
) {
  const api = store(db, owner, session);
  const [row] = await api.readRows({ id });
  if (!row || row.expense) return [];
  if (row.counterpart) return api.readRows({ id: row.counterpart });
  const bound = (n: number) =>
    new Date(Date.parse(row.date) + n * 86400000).toISOString().slice(0, 10);
  return api.readRows({
    account: { $ne: row.account },
    date: { $gte: bound(-7), $lte: bound(7) },
    cents: -row.cents,
    expense: { $exists: false },
    counterpart: { $exists: false },
  });
}

// The transaction pipeline for totals-only accounts never returns individual entries.
export async function sharedAccounts(
  db: mongo.Db,
  owner: string,
  session: mongo.ClientSession,
  month: string,
): Promise<SharedAccount[]> {
  const { accounts, rows } = collections(db);
  const allowed = await accounts
    .find(
      { owner, visibility: { $in: ["Shared", "Shared totals"] } },
      { session, projection: { id: 1, name: 1, type: 1, visibility: 1 } },
    )
    .toArray();
  if (!allowed.length) return [];
  const kind = {
    $ifNull: [
      "$kind",
      {
        $cond: [
          { $gt: ["$cents", 0] },
          "Expense",
          { $cond: [{ $eq: ["$state", "refund"] }, "Refund", "Credit"] },
        ],
      },
    ],
  };
  const totals = await rows
    .aggregate<Totals & { _id: { account: string; month: string } }>(
      [
        { $match: { owner, account: { $in: allowed.map((a) => a.id) } } },
        {
          $project: {
            month: { $substrBytes: ["$date", 0, 7] },
            account: 1,
            cents: 1,
            kind,
          },
        },
        {
          $group: {
            _id: { account: "$account", month: "$month" },
            income: {
              $sum: {
                $cond: [
                  { $eq: ["$kind", "Income"] },
                  { $multiply: [-1, "$cents"] },
                  0,
                ],
              },
            },
            spending: {
              $sum: {
                $cond: [{ $in: ["$kind", ["Expense", "Refund"]] }, "$cents", 0],
              },
            },
            credits: {
              $sum: {
                $cond: [
                  { $eq: ["$kind", "Credit"] },
                  { $multiply: [-1, "$cents"] },
                  0,
                ],
              },
            },
          },
        },
      ],
      { session },
    )
    .toArray();
  const details = allowed
    .filter((a) => a.visibility === "Shared")
    .map((a) => a.id);
  const records = details.length
    ? await rows
        .find(
          { owner, account: { $in: details }, date: monthRange(month) },
          {
            session,
            projection: {
              _id: 0,
              account: 1,
              merchant: 1,
              cents: 1,
              date: 1,
              kind: 1,
              state: 1,
              allocations: 1,
            },
          },
        )
        .toArray()
    : [];
  return allowed.map((a) => ({
    owner,
    id: a.id,
    name: a.name,
    type: a.type ?? "Chequing",
    months: Object.fromEntries(
      totals
        .filter((t) => t._id.account === a.id)
        .map(({ _id, ...t }) => [_id.month, t]),
    ),
    rows:
      a.visibility === "Shared"
        ? records
            .filter((r) => r.account === a.id)
            .map((r: Row) => ({
              date: r.date,
              merchant: r.merchant,
              cents: r.cents,
              kind: kindOf(r),
              allocations: r.allocations,
            }))
        : undefined,
  }));
}
