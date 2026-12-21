import type { Controller, Response as Reply } from "@server/http";
import { connect } from "@server/db/hosted";
import * as homes from "@server/controllers/householdController";
import User from "@server/models/user";
import Household, { checkSettings } from "@server/models/household";
import Expense from "@server/models/expense";
import { categoryIcons } from "@server/categoryIcons";
import * as bills from "@server/controllers/expenseController";
import { refreshAlerts, settings } from "@server/alerts";
import { scheduleService, database } from "@server/schedules";

export const scheduler = scheduleService({
  ...database,
  async commit(old, next, posted) {
    const saved = await database.commit(old, next, posted);
    if (saved) {
      await Household.updateOne(
        { _id: next?.householdId ?? old?.householdId },
        { $inc: { syncRevision: 1 } },
      ).catch((error) => console.error("Schedule sync failed", error));
    }
    return saved;
  },
  async list(id) {
    if (id) return database.list(id);
    const home = await Household.findOne({ accountHome: true })
      .select("_id")
      .lean();
    return home ? database.list(String(home._id)) : [];
  },
});
const routes: Record<string, Controller> = {
  "GET households": async (_, res) =>
    res.json(await Household.find({ accountHome: true }).lean()),
  "GET households/id": homes.getHouseholds,
  "PATCH households/id/category-icon": async (req, res) => {
    const { category, icon } = req.body ?? {};
    if (
      typeof category !== "string" ||
      !category.trim() ||
      category.length > 100 ||
      !categoryIcons.includes(icon)
    )
      return res.sendStatus(400);
    // Update one choice atomically, including on households created before icons.
    const name = { $literal: category };
    const home = await Household.findOneAndUpdate(
      { _id: req.params.id, accountHome: true },
      [
        {
          $set: {
            syncRevision: { $add: [{ $ifNull: ["$syncRevision", 0] }, 1] },
            categories: {
              $cond: [
                { $in: [name, { $ifNull: ["$categories", []] }] },
                "$categories",
                { $concatArrays: [{ $ifNull: ["$categories", []] }, [name]] },
              ],
            },
            categoryIcons: {
              $concatArrays: [
                {
                  $filter: {
                    input: { $ifNull: ["$categoryIcons", []] },
                    cond: { $ne: ["$$this.category", name] },
                  },
                },
                { $literal: [{ category, icon }] },
              ],
            },
          },
        },
      ],
      { updatePipeline: true, returnDocument: "after" },
    );
    return home ? res.json(home) : res.sendStatus(404);
  },
  "PUT households/id": async (req, res) => {
    let input;
    try {
      input = checkSettings(req.body);
    } catch {
      return res
        .status(400)
        .json({ message: "Check household name and percentages." });
    }
    const { name, categories, members, categoryIcons } = input;
    if (!members?.length) return res.sendStatus(400);
    const updated = await Household.findOneAndUpdate(
      {
        _id: req.params.id,
        accountHome: true,
        members: { $size: members.length },
        "members.userId": { $all: members.map((m) => m.userId) },
      },
      { $set: { name, categories, members, categoryIcons }, $inc: { syncRevision: 1 } },
      { returnDocument: "after" },
    );
    if (!updated)
      return res
        .status(409)
        .json({ message: "Household members changed. Reload and try again." });
    return res.json(updated);
  },
  "GET users": async (_, res) => {
    const home = await Household.findOne({ accountHome: true }).lean();
    return res.json(
      await User.find({
        _id: { $in: home?.members.map((m) => m.userId) ?? [] },
      })
        .select("name image")
        .lean(),
    );
  },
  "POST expenses": bills.createExpense,
  "GET expenses/id": bills.getExpenses,
  "PUT expenses/id": bills.updateExpense,
  "DELETE expenses/id": bills.deleteExpense,
  "PATCH households/id/alerts": async (req, res) => {
    const result = await refreshAlerts(req.params.id, settings(req.body));
    if (!result) return res.sendStatus(404);
    return res.json(result);
  },
  "GET schedules/id": async (req, res) =>
    res.json(await scheduler.list(String(req.params.home))),
  "POST schedules/id": scheduler.change,
  "PATCH schedules/id/id": scheduler.change,
  "PUT schedules/id/id": scheduler.change,
  "DELETE schedules/id/id": scheduler.change,
};

export async function dispatch(request: Request, path: string[]) {
  const { method } = request;
  if (method === "GET" && path.join("/") === "health")
    return Response.json({ status: "healthy", storage: "mongo" });
  const [resource, first, second] = path;
  if (method === "GET" && resource === "revision" && path.length === 1) {
    try {
      await connect();
      const home = await Household.findOne({ accountHome: true })
        .select("syncRevision -_id")
        .lean();
      return Response.json(home?.syncRevision ?? 0, {
        headers: { "Cache-Control": "private, no-store" },
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  }
  const key = path
    .map((part, i) => (i && /^[0-9a-f]{24}$/i.test(part) ? "id" : part))
    .join("/");
  const handler = routes[method + " " + key];
  if (!handler || path.slice(1).includes("id"))
    return new Response(null, { status: 404 });
  let body;
  if (request.body) {
    // Next can supply a stream even when a DELETE has no payload.
    const optional = method === "DELETE" && resource === "expenses";
    const raw = optional ? await request.text() : undefined;
    if (raw !== "") {
      if (!request.headers.get("content-type")?.startsWith("application/json"))
        return new Response(null, { status: 415 });
      try {
        body = raw === undefined ? await request.json() : JSON.parse(raw);
      } catch {
        return new Response(null, { status: 400 });
      }
    }
  }
  const params: Record<string, string> =
    resource === "schedules" ? { home: first, id: second } : { id: first };
  let status = 200;
  let response: Response | undefined;
  const reply: Reply = {
    status(n) {
      status = n;
      return this;
    },
    json(data) {
      response = Response.json(
        status >= 500 ? { message: "Could not complete request." } : data,
        { status },
      );
    },
    end() {
      response = new Response(null, { status });
    },
    send() {
      this.end();
    },
    sendStatus(n) {
      this.status(n).end();
    },
  };
  try {
    await connect();
    if (method === "GET" && resource === "households" && !first)
      await scheduler.tick();
    // The original local/test ledger is separate from the Google household.
    const homeId =
      resource === "expenses" && method !== "GET" ? body?.householdId : first;
    if (resource !== "users" && !(resource === "households" && !first)) {
      const home = await Household.findOne({ accountHome: true }).lean();
      if (!home) return new Response(null, { status: 404 });
      if (resource === "expenses" && first && method !== "GET") {
        if (!(await Expense.exists({ _id: first, householdId: home._id })))
          return new Response(null, { status: 404 });
      }
      if (
        !(resource === "expenses" && method === "DELETE") &&
        String(home._id) !== homeId
      )
        return new Response(null, { status: 404 });
    }
    await handler({ params, body, method }, reply);
    return response ?? new Response(null, { status: 500 });
  } catch {
    return Response.json(
      {
        message:
          "Could not process request. Check the database configuration and submitted values.",
      },
      { status: 503 },
    );
  }
}
