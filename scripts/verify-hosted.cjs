const { spawn } = require("node:child_process");
const path = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const cwd = path.resolve(__dirname, "../frontend");
const url = "http://127.0.0.1:3311";
const server = spawn(
  process.execPath,
  [
    require.resolve("next/dist/bin/next", { paths: [cwd] }),
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    "3311",
  ],
  {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      NODE_ENV: "production",
      AUTH_URL: url,
      AUTH_SECRET: "",
      AUTH_GOOGLE_ID: "",
      AUTH_GOOGLE_SECRET: "",
      HEARTH_LOCAL: "1",
      CRON_SECRET: "",
      MONGODB_URI: "",
    },
  },
);
async function verify() {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw Error("Next exited early");
    try {
      await fetch(url + "/manifest.webmanifest");
      break;
    } catch {
      await wait(500);
    }
  }
  const request = (route, options = {}) =>
    fetch(url + route, { redirect: "manual", ...options });
  const page = await request("/");
  assert.equal(page.status, 307);
  assert.equal(new URL(page.headers.get("location"), url).pathname, "/signin");
  assert.equal((await request("/signin")).status, 200);
  for (const route of [
    "/api/households",
    "/api/statements",
    "/api/users",
    "/api/expenses/123",
    "/api/schedules/123",
    "/api/cron/recurring",
  ])
    assert.equal((await request(route)).status, 401, route);
  assert.equal(
    (await request("/api/expenses", { method: "POST" })).status,
    401,
  );
  const manifest = await (await request("/manifest.webmanifest")).json();
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons)
    assert.equal((await request(icon.src)).status, 200);
  console.log(
    "Production pages, API, cron and installation manifest verified.",
  );
}
verify()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => server.kill());
