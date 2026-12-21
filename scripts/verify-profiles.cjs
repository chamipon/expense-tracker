// Optional integration test. Requires mongodb-memory-server-core and a production build.
const { MongoMemoryServer } = require("mongodb-memory-server-core");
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
  const mongo = await MongoMemoryServer.create({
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
            "content-type": "application/json",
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
