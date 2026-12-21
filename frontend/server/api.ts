import type { Controller, Response as Reply } from "@server/http";
import { connect } from "@server/db/hosted";
import * as homes from "@server/controllers/householdController";
import * as users from "@server/controllers/userController";
import * as bills from "@server/controllers/expenseController";
import { refreshAlerts, settings } from "@server/alerts";
import { scheduleService, database } from "@server/schedules";

export const scheduler = scheduleService(database);
const routes: Record<string, Controller> = {
  "GET households": homes.listHouseholds,
  "POST households": homes.createHousehold,
  "GET households/id": homes.getHouseholds,
  "PUT households/id": homes.updateHousehold,
  "DELETE households/id": homes.deleteHousehold,
  "GET users": users.listUsers,
  "POST users": users.createUser,
  "GET users/id": users.getUsers,
  "PUT users/id": users.updateUser,
  "DELETE users/id": users.deleteUser,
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
  const key = path
    .map((part, i) => (i && /^[0-9a-f]{24}$/i.test(part) ? "id" : part))
    .join("/");
  const handler = routes[method + " " + key];
  if (!handler || path.slice(1).includes("id"))
    return new Response(null, { status: 404 });
  let body;
  if (request.body) {
    if (!request.headers.get("content-type")?.startsWith("application/json"))
      return new Response(null, { status: 415 });
    try {
      body = await request.json();
    } catch {
      return new Response(null, { status: 400 });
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
