// node --experimental-strip-types --env-file=frontend/.env.local scripts/migrate-finances.cjs [--prepare|--apply|--verify]
const mongoose = require("../frontend/node_modules/mongoose");
const { isDeepStrictEqual } = require("node:util");
const {
  store,
  collections,
  ensureIndexes,
} = require("../frontend/server/finance-store.ts");

function check(ok, code) {
  if (!ok) throw Object.assign(new Error(), { check: code });
}
async function migrate(client, db, mode) {
  check(["--check", "--prepare", "--apply", "--verify"].includes(mode), "mode");
  const source = db.collection("statement_inboxes");
  const dest = collections(db);
  const counts = {
    members: 0,
    accounts: 0,
    transactions: 0,
    rules: 0,
    links: 0,
    pairs: 0,
  };
  const copying = mode === "--apply" || mode === "--prepare";
  if (copying) await ensureIndexes(db);
  const session = client.startSession();
  try {
    const members = await source.find({}, { projection: { _id: 1 } }).toArray();
    for (const { _id } of members) {
      const result = await session.withTransaction(
        async () => {
          const legacy = await source.findOne(
            { _id },
            { session, projection: { _id: 0 } },
          );
          check(
            legacy && Number.isSafeInteger(legacy.revision),
            "legacy revision",
          );
          const owner = String(_id);
          const box = { ...legacy, financeRules: legacy.financeRules ?? [] };
          const ids = new Set(box.accounts.map((a) => a.id));
          const rows = new Map(box.rows.map((r) => [r.id, r]));
          check(
            ids.size === box.accounts.length && rows.size === box.rows.length,
            "unique identifiers",
          );
          for (const r of box.rows) {
            check(
              ids.has(r.account) &&
                /^\d{4}-\d{2}-\d{2}$/.test(r.date) &&
                Number.isSafeInteger(r.cents),
              "row integrity",
            );
            if (r.counterpart)
              check(
                rows.get(r.counterpart)?.counterpart === r.id,
                "pair integrity",
              );
          }
          const api = store(db, owner, session);
          const state = await dest.state.findOne({ owner }, { session });
          if (!state) {
            check(mode !== "--verify", "not migrated");
            for (const col of [dest.accounts, dest.rows, dest.rules])
              check(
                !(await col.findOne({ owner }, { session })),
                "unexpected destination data",
              );
            if (copying)
              await api.write(
                { accounts: [], rows: [], rules: [], revision: 0 },
                box,
                box.revision,
              );
          } else {
            check(
              state.sourceRevision === box.revision,
              "legacy data changed after migration",
            );
            check(
              state.revision >= box.revision,
              "invalid destination revision",
            );
          }
          if (mode !== "--check" || state) {
            const current = await api.metadata();
            if (current.revision === box.revision) {
              current.rows = await api.readRows({});
              check(isDeepStrictEqual(current, box), "field comparison");
            } else {
              check(state?.sourceRevision === box.revision, "diverged source");
            }
          }
          if (mode === "--prepare") await session.abortTransaction();
          return {
            members: 1,
            accounts: ids.size,
            transactions: rows.size,
            rules: box.rules.length + box.financeRules.length,
            links: box.rows.filter((r) => r.expense).length,
            pairs: box.rows.filter((r) => r.counterpart).length / 2,
          };
        },
        { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } },
      );
      for (const k in counts) counts[k] += result[k];
    }
  } finally {
    await session.endSession();
  }
  return counts;
}
module.exports = { migrate };
if (require.main === module)
  (async () => {
    const dbName = process.env.HEARTH_DB;
    check(
      /^hearth[a-z0-9_-]*$/i.test(dbName || "") && process.env.MONGODB_URI,
      "configuration",
    );
    const mode = process.argv[2] || "--check";
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName,
      serverSelectionTimeoutMS: 10000,
    });
    const db = mongoose.connection.db;
    const client = mongoose.connection.getClient();
    console.log(mode, await migrate(client, db, mode));
    if (mode === "--apply")
      console.log("verified", await migrate(client, db, "--verify"));
  })()
    .catch((e) => {
      console.error("Migration stopped", e.check || e.name, e.code || "");
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
