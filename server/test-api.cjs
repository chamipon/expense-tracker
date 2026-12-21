const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { fileRouter } = require("./dist/routes/file");
const { mkdtempSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");

test("file ledger persists expenses, recurring payments and balance alerts across restarts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "hearth-test-"));
  process.env.LEDGER_FILE = join(dir, "ledger.json");
  const app = express();
  app.use(express.json());
  let routes = fileRouter();
  app.use((req, res, next) => routes(req, res, next));
  const server = app.listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.once("listening", resolve));
  async function api(path, data, method = data ? "POST" : "GET", status) {
    const r = await fetch(
      "http://127.0.0.1:" + server.address().port + "/" + path,
      {
        method,
        body: JSON.stringify(data),
        headers: { "Content-Type": "application/json" },
      },
    );
    if (status) assert.equal(r.status, status);
    else if (!r.ok) assert.fail(await r.text());
    if (r.status !== 204) return r.json();
  }
  const a = (await api("users", { name: "Alex" }))._id,
    b = (await api("users", { name: "Sam" }))._id;
  const home = {
    name: "Test home",
    members: [
      { userId: a, percent: 60 },
      { userId: b, percent: 40 },
    ],
    categories: ["Books"],
  };
  const h = await api("households", home);
  assert.deepEqual(h.members, home.members);
  await api("households/" + h._id, { ...home, name: "Updated" }, "PUT");
  const data = {
    description: "Sobeys",
    householdId: h._id,
    createdBy: a,
    expenseDate: "2026-12-20",
    currency: "CAD",
    splitMethod: "percentage",
    amountCents: 100,
    payments: [{ userId: a, amountCents: 100 }],
    shares: [
      { userId: a, percent: 60, paidCents: 100, owedCents: 60, netCents: 40 },
      { userId: b, percent: 40, paidCents: 0, owedCents: 40, netCents: -40 },
    ],
  };
  await api("expenses", { ...data, amountCents: 101 }, "POST", 400);
  const e = await api("expenses", data);
  const alertPath = "households/" + h._id + "/alerts";
  const getAlerts = async () => (await api("households/" + h._id)).alerts;
  await api(alertPath, { thresholdCents: -1 }, "PATCH", 400);
  const first = await api(alertPath, { thresholdCents: 40 }, "PATCH");
  assert.deepEqual(first.events, []);
  const second = await api("expenses", data);
  const third = await api("expenses", data);
  routes = fileRouter();
  const crossing = await getAlerts();
  assert.equal(crossing.events.length, 1);
  assert.equal(crossing.events[0].debtor, b);
  assert.equal(crossing.events[0].amountCents, 80);
  await api("expenses/" + second._id, undefined, "DELETE", 204);
  await api("expenses/" + third._id, undefined, "DELETE", 204);
  assert.deepEqual((await getAlerts()).active, []);
  await api("households/" + h._id, { ...home, name: "Updated" }, "PUT");
  assert.equal((await getAlerts()).events.length, 1);
  const path = "expenses/" + e._id;
  await api(path, { ...data, version: 1, category: "Groceries" }, "PUT");
  await api(path, { ...data, version: 1 }, "PUT", 409);
  routes = fileRouter();
  assert.equal((await api("households"))[0].name, "Updated");
  assert.equal((await api("expenses/" + h._id))[0].category, "Groceries");
  await api(path, undefined, "DELETE", 204);
  await api("expenses", {
    ...data,
    kind: "settlement",
    description: "Repayment",
    shares: [
      { ...data.shares[0], percent: 0, owedCents: 0, netCents: 100 },
      { ...data.shares[1], percent: 100, owedCents: 100, netCents: -100 },
    ],
  });
  routes = fileRouter();
  const items = await api("expenses/" + h._id);
  assert.equal(items.length, 1);
  assert.equal(items[0].kind, "settlement");
  assert.equal((await getAlerts()).events.length, 2);
  await api("expenses/" + items[0]._id, undefined, "DELETE", 204);
  assert.deepEqual((await getAlerts()).active, []);
  let today = "2027-01-30";
  routes = fileRouter(() => today);
  const pathSchedules = "schedules/" + h._id;
  const template = { ...data, expenseDate: "2027-01-31" };
  const s = await api(pathSchedules, { frequency: "Monthly", template });
  const target = pathSchedules + "/" + s._id;
  const posted = async () =>
    (await api("expenses/" + h._id)).filter((e) => e.scheduleId === s._id);
  assert.equal((await posted()).length, 0);
  today = "2027-03-31";
  routes = fileRouter(() => today);
  await Promise.all([routes.tick(), routes.tick()]);
  assert.deepEqual(
    (await posted()).map((e) => e.expenseDate),
    ["2027-01-31", "2027-02-28", "2027-03-31"],
  );
  await api(target, { version: 1, paused: true }, "PATCH", 409);
  const paused = await api(target, { version: 2, paused: true }, "PATCH");
  today = "2027-05-15";
  await routes.tick();
  const resumed = await api(
    target,
    { version: paused.version, paused: false },
    "PATCH",
  );
  assert.equal(resumed.next, "2027-05-31");
  const edited = await api(
    target,
    {
      version: resumed.version,
      template: {
        ...template,
        description: "New bill",
        expenseDate: resumed.next,
      },
      frequency: "Monthly",
      until: "2027-06-30",
    },
    "PUT",
  );
  today = "2027-07-31";
  await routes.tick();
  const all = await posted();
  assert.equal(all.length, 5);
  assert.equal((await getAlerts()).events.length, 3);
  await api(alertPath, { thresholdCents: null }, "PATCH");
  assert.deepEqual((await getAlerts()).active, []);
  assert.equal(all[4].description, "New bill");
  assert.equal(all[4].expenseDate, "2027-06-30");
  assert.equal(all[0].description, "Sobeys");
  assert.equal((await api(pathSchedules))[0].next, "");
  await api(target, { version: edited.version + 1 }, "DELETE", 204);
  assert.equal((await posted()).length, 5);
});

test("calendar intervals and skipped months preserve the original billing day", () => {
  const { advance } = require("./dist/routes/schedules");
  assert.equal(advance("2028-02-29", "Yearly", 29), "2029-02-28");
  assert.equal(advance("2031-02-28", "Yearly", 29), "2032-02-29");
  assert.equal(advance("2028-01-31", "Monthly", 31), "2028-02-29");
  assert.equal(advance("2028-01-31", "Quarterly", 31), "2028-04-30");
  assert.equal(advance("2027-12-31", "Daily", 31), "2028-01-01");
  assert.equal(advance("2027-12-31", "Weekly", 31), "2028-01-07");
  assert.equal(advance("2027-12-31", "Every two weeks", 31), "2028-01-14");
});
