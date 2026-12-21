import {
  shiftMonth,
  type ReportData,
  type Group,
} from "@/lib/financial-report";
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
  const totals = await monthlyTotals(
    db,
    owner,
    session,
    allowed.map((a) => a.id),
  );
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
async function monthlyTotals(
  db: mongo.Db,
  owner: string,
  session: mongo.ClientSession,
  ids: string[],
  bounds: { date?: { $gte: string; $lt: string } } = {},
) {
  return collections(db)
    .rows.aggregate<Totals & { _id: { account: string; month: string } }>(
      [
        { $match: { owner, account: { $in: ids }, ...bounds } },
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
}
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

export async function financialReport(
  db: mongo.Db,
  session: mongo.ClientSession,
  viewer: string,
  members: string[],
  month: string,
  scope: string,
) {
  const result: ReportData = { months: {}, groups: [], limited: false };
  const { accounts, rows } = collections(db);
  const end = month + "-32";
  for (const owner of members) {
    const mine = owner === viewer;
    if ((scope === "mine" && !mine) || (scope === "others" && mine)) continue;
    const allowed = await accounts
      .find(
        {
          owner,
          ...(mine ? {} : { visibility: { $in: ["Shared", "Shared totals"] } }),
        },
        { session, projection: { id: 1, visibility: 1 } },
      )
      .toArray();
    const selected = allowed.filter(
      (a) => !scope || scope === "mine" || scope === "others" || scope === a.id,
    );
    if (!selected.length) continue;
    const totals = await monthlyTotals(
      db,
      owner,
      session,
      selected.map((a) => a.id),
      { date: { $gte: shiftMonth(month, -23) + "-01", $lt: end } },
    );
    for (const t of totals) {
      const m = (result.months[t._id.month] ??= {
        income: 0,
        spending: 0,
        credits: 0,
      });
      m.income += t.income;
      m.spending += t.spending;
      m.credits += t.credits;
    }
    // Narrow the account list before looking at merchant names or allocations.
    const ids = selected
      .filter((a) => mine || a.visibility === "Shared")
      .map((a) => a.id);
    if (ids.length !== selected.length) result.limited = true;
    if (!ids.length) continue;
    const amounts = await rows
      .aggregate<Group>(
        [
          {
            $match: {
              owner,
              account: { $in: ids },
              date: { $gte: shiftMonth(month, -11) + "-01", $lt: end },
            },
          },
          {
            $project: {
              month: { $substrBytes: ["$date", 0, 7] },
              kind,
              cents: 1,
              merchant: 1,
              allocations: 1,
            },
          },
          { $match: { kind: { $in: ["Expense", "Refund", "Income"] } } },
          {
            $project: {
              month: 1,
              entries: {
                $cond: [
                  { $eq: ["$kind", "Income"] },
                  [
                    {
                      type: "Income source",
                      name: "$merchant",
                      value: { $multiply: [-1, "$cents"] },
                    },
                  ],
                  {
                    $concatArrays: [
                      [
                        {
                          type: "Merchant",
                          name: "$merchant",
                          value: "$cents",
                        },
                      ],
                      {
                        $cond: [
                          {
                            $gt: [
                              { $size: { $ifNull: ["$allocations", []] } },
                              0,
                            ],
                          },
                          {
                            $map: {
                              input: "$allocations",
                              as: "part",
                              in: {
                                type: "Category",
                                name: "$$part.category",
                                value: {
                                  $cond: [
                                    { $eq: ["$kind", "Refund"] },
                                    { $multiply: [-1, "$$part.cents"] },
                                    "$$part.cents",
                                  ],
                                },
                              },
                            },
                          },
                          [
                            {
                              type: "Category",
                              name: "Uncategorized",
                              value: "$cents",
                            },
                          ],
                        ],
                      },
                    ],
                  },
                ],
              },
            },
          },
          { $unwind: "$entries" },
          {
            $group: {
              _id: {
                month: "$month",
                type: "$entries.type",
                name: "$entries.name",
              },
              value: { $sum: "$entries.value" },
            },
          },
          {
            $project: {
              _id: 0,
              month: "$_id.month",
              name: "$_id.name",
              type: "$_id.type",
              value: 1,
            },
          },
        ],
        { session },
      )
      .toArray();
    for (const amount of amounts) result.groups.push(amount);
  }
  return result;
}
