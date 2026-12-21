// Optional integration test. Requires mongodb-memory-server-core and a production build.
const { MongoMemoryReplSet } = require("mongodb-memory-server-core");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { resolve } = require("node:path");
const cwd = resolve(__dirname, "../frontend");
const base = "http://127.0.0.1:3313";
const secret = randomUUID();
async function run() {
  const { encode } = await import("../frontend/node_modules/next-auth/jwt.js");
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1 },
    binary: { version: "7.0.14" },
  });
  const server = spawn(
    process.execPath,
    [
      require.resolve("next/dist/bin/next", { paths: [cwd] }),
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      "3313",
    ],
    {
      cwd,
      stdio: "inherit",
      env: {
        ...process.env,
        NODE_ENV: "production",
        AUTH_URL: base,
        AUTH_SECRET: secret,
        AUTH_GOOGLE_ID: "test",
        AUTH_GOOGLE_SECRET: "test",
        HEARTH_GOOGLE_IDS: "111,222",
        HEARTH_DB: "hearth_test",
        MONGODB_URI: mongo.getUri(),
        CRON_SECRET: randomUUID(),
      },
    },
  );
  try {
    for (let i = 0; i < 60; i++) {
      if (server.exitCode !== null) throw Error("Next exited early");
      try {
        await fetch(base + "/signin");
        break;
      } catch {
        await wait(500);
      }
    }
    async function client(sub, name) {
      const salt = "authjs.session-token";
      const token = await encode({
        secret,
        salt,
        token: {
          sub,
          name,
          picture: "https://lh3.googleusercontent.com/avatar",
        },
      });
      return (path, body, method = body ? "PUT" : "GET") =>
        fetch(base + path, {
          redirect: "manual",
          method,
          headers: {
            cookie: salt + "=" + token,
            origin: base,
            ...(body !== undefined && { "content-type": "application/json" }),
          },
          body: JSON.stringify(body),
        });
    }
    const a = await client("111", "Alex Smith"),
      b = await client("222", "Sam Smith"),
      c = await client("333", "Guest");
    assert.equal((await c("/api/users")).status, 403);
    assert.equal((await c("/")).status, 307);
    assert.equal((await a("/signin")).status, 307);
    assert.match(
      (await a("/api/auth/session")).headers.get("set-cookie"),
      /Expires=/i,
    );
    async function visit(person) {
      const page = await person("/");
      const html = await page.text();
      assert.equal(page.status, 200);
      assert.ok(html.includes("Loading household"));
    }
    await visit(a);
    const home = async () => (await (await a("/api/households")).json())[0];
    assert.equal((await home()).members[0].percent, 100);
    await Promise.all([visit(b), visit(a), visit(b)]);
    const users = await (await a("/api/users")).json();
    assert.equal(users.length, 2);
    assert.ok(users.every((u) => u.image && !u.googleId));
    const h = await home();
    assert.deepEqual(
      h.members.map((m) => m.percent),
      [50, 50],
    );
    const path = "/api/households/" + h._id;
    h.members[0].percent = 65;
    h.members[1].percent = 35;
    assert.equal((await a(path, h)).status, 200);
    assert.equal(
      (await a(path, { ...h, members: [{ ...h.members[0], percent: 100 }] }))
        .status,
      409,
    );
    assert.equal((await a("/api/users", { name: "Fake" }, "POST")).status, 404);
    await visit(await client("111", "Alex Renamed"));
    assert.deepEqual(
      (await home()).members.map((m) => m.percent),
      [65, 35],
    );
    assert.ok(
      (await (await a("/api/users")).json()).some(
        (u) => u.name === "Alex Renamed" && u._id === h.members[0].userId,
      ),
    );
    const url = "/api/statements";
    assert.equal((await c(url)).status, 403);
    let box = await (await a(url)).json();
    const change = async (cmd) => {
      const r = await a(url, { revision: box.revision, ...cmd }, "POST");
      const body = await r.json();
      assert.equal(r.status, 200, body.message);
      box = body;
    };
    const mapping = {
      date: 0,
      description: 1,
      amount: 2,
      credit: -1,
      mode: "negative",
      format: "ymd",
      decimal: ".",
      header: true,
      labels: ["Date", "Merchant", "Amount"],
      delimiter: ",",
    };
    const lines = [
      { date: "2026-04-01", merchant: "Store", cents: 20000 },
      { date: "2026-04-02", merchant: "Private", cents: 1000 },
      { date: "2026-04-04", merchant: "Return", cents: -4000 },
    ];
    await change({ account: { id: "", name: "Card", mapping }, lines });
    assert.equal((await (await b(url)).json()).rows.length, 0);
    assert.equal(
      (
        await b(
          url,
          {
            revision: 0,
            decisions: [{ id: box.rows[0].id, action: "exclude" }],
          },
          "POST",
        )
      ).status,
      400,
    );
    await change({ account: box.accounts[0], lines });
    assert.equal(box.rows.length, 3);
    const ledger = async () => await (await b("/api/expenses/" + h._id)).json();
    assert.equal((await ledger()).length, 0);
    const [purchase, personal, credit] = box.rows;
    const share = {
      id: purchase.id,
      action: "share",
      shared: 14000,
      percent: 50,
      title: "Groceries",
      category: "Groceries",
    };
    assert.equal(
      (
        await a(
          url,
          { revision: box.revision, decisions: [share, share] },
          "POST",
        )
      ).status,
      400,
    );
    assert.equal((await ledger()).length, 0);
    await change({
      decisions: [share, { id: personal.id, action: "exclude" }],
      rule: {
        match: "private",
        action: "exclude",
        title: "Private",
        category: "Other",
        percent: 50,
      },
    });
    await change({
      account: box.accounts[0],
      lines: [{ ...lines[1], date: "2026-04-05" }],
    });
    assert.equal(box.rows.at(-1).state, "excluded");
    assert.equal((await (await b(url)).json()).rules.length, 0);
    const [expense] = await ledger();
    assert.equal(expense.amountCents, 14000);
    assert.equal(expense.shares[1].owedCents, 7000);
    assert.equal(expense.payments[0].userId, h.members[0].userId);
    await change({ decisions: [{ id: purchase.id, action: "undo" }] });
    await change({
      decisions: [
        {
          id: purchase.id,
          action: "link",
          shared: 14000,
          expense: expense._id,
          version: expense.version,
        },
      ],
    });
    assert.equal((await ledger()).length, 1);
    await change({
      decisions: [
        {
          id: credit.id,
          action: "refund",
          expense: expense._id,
          version: expense.version,
        },
      ],
    });
    assert.equal((await ledger())[0].amountCents, 10000);
    await change({ decisions: [{ id: credit.id, action: "undo" }] });
    assert.equal((await ledger())[0].amountCents, 14000);
    await change({
      account: box.accounts[0],
      lines: [{ ...lines[2], cents: -14000 }],
    });
    const full = box.rows.at(-1);
    await change({
      decisions: [
        {
          id: full.id,
          action: "refund",
          expense: expense._id,
          version: (await ledger())[0].version,
        },
      ],
    });
    assert.equal((await ledger()).length, 0);
    await change({ decisions: [{ id: full.id, action: "undo" }] });
    assert.equal((await ledger())[0].amountCents, 14000);
    const originalAccount = box.accounts[0].id;
    assert.equal((await ledger()).length, 1);
    const deleteUrl = "/api/expenses/" + expense._id;
    assert.equal((await c(deleteUrl, {}, "DELETE")).status, 403);
    if (process.env.TEST_IMPORT_DIALOG) {
      const token = await encode({
        secret,
        salt: "authjs.session-token",
        token: { sub: "111", name: "Alex Renamed" },
      });
      const otherToken = await encode({
        secret,
        salt: "authjs.session-token",
        token: { sub: "222", name: "Sam Smith" },
      });
      await require("./verify-import-dialog.cjs")(base, token, otherToken);
      box = await (await a(url)).json();
    } else {
      assert.equal((await a(deleteUrl, undefined, "DELETE")).status, 204);
    }
    assert.equal((await ledger()).length, 0);
    await change({ removeAccount: originalAccount });
    assert.ok(box.rows.every((row) => row.account !== originalAccount));
    assert.equal((await a(deleteUrl, {}, "DELETE")).status, 404);
    console.log(
      "Statement privacy, overlap detection, atomic approvals, exclusions, links and refunds passed",
    );
    console.log(
      "Account access, profile sync, membership and split preservation passed",
    );
  } finally {
    server.kill();
    await mongo.stop();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
