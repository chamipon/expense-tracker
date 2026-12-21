const { mongo } = require("../frontend/node_modules/mongoose");
const assert = require("node:assert/strict");
const { migrate } = require("./migrate-finances.cjs");
const { store, collections } = require("../frontend/server/finance-store.ts");
async function test() {
  const uri = process.env.TEST_MONGO_URI;
  assert.ok(uri?.startsWith("mongodb://127.0.0.1:"));
  const client = await mongo.MongoClient.connect(uri);
  try {
    const db = client.db("hearth_test");
    const _id = new mongo.ObjectId(),
      owner = String(_id);
    const account = {
      id: "card",
      name: "Example",
      mapping: { header: true },
      visibility: "Private",
    };
    const legacy = {
      _id,
      revision: 19,
      accounts: [
        account,
        { id: "savings", name: "Savings", visibility: "Shared totals" },
      ],
      rules: [
        {
          action: "review",
          match: "example",
          percent: 60,
          category: "Food",
          title: "Example",
        },
      ],
      financeRules: [
        {
          kind: "Expense",
          category: "Food",
          incoming: false,
          match: "example",
        },
      ],
      rows: Array.from({ length: 11000 }, (_, i) => ({
        id: "row-" + i,
        merchant: "A".repeat(185),
        cents: 300,
        account: "card",
        date: "2024-" + String((i % 12) + 1).padStart(2, "0") + "-01",
        state: "excluded",
        kind: "Expense",
        allocations: [{ category: "Food", cents: 300 }],
      })),
    };
    Object.assign(legacy.rows[0], {
      state: "linked",
      expense: "link",
      shared: 150,
      version: 1,
    });
    Object.assign(legacy.rows[1], { counterpart: "row-2", kind: "Transfer" });
    Object.assign(legacy.rows[2], {
      account: "savings",
      cents: -300,
      counterpart: "row-1",
      kind: "Transfer",
    });
    assert.ok(Buffer.byteLength(JSON.stringify(legacy)) > 3500000);
    const source = db.collection("statement_inboxes");
    await source.insertOne(legacy);
    const before = await migrate(client, db, "--check");
    assert.equal(before.links, 1);
    assert.deepEqual(await migrate(client, db, "--prepare"), before);
    assert.equal(await collections(db).rows.countDocuments({ owner }), 0);
    assert.deepEqual(await migrate(client, db, "--apply"), before);
    assert.deepEqual(await migrate(client, db, "--apply"), before);
    assert.deepEqual(await migrate(client, db, "--verify"), before);
    const output = collections(db);
    assert.equal(await output.rows.countDocuments({ owner }), 11000);
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        const api = store(db, owner, session);
        const box = await api.metadata();
        box.rows = await api.affected({
          finance: { transaction: { id: "row-999" } },
        });
        assert.equal(box.rows.length, 1);
        const prior = structuredClone(box);
        box.rows[0].merchant = "Updated";
        box.revision++;
        await api.write(prior, box);
      });
    } finally {
      await session.endSession();
    }
    assert.equal(
      (await output.rows.findOne({ owner, id: "row-999" })).merchant,
      "Updated",
    );
    assert.deepEqual(await source.findOne({ _id }), legacy);
    await migrate(client, db, "--apply");
    assert.equal(
      (await output.rows.findOne({ owner, id: "row-999" })).merchant,
      "Updated",
    );
    console.log(
      "Verified migration of 11,000 transactions, repeat safety, isolated update and original preservation",
    );
  } finally {
    await client.close();
  }
}
test().catch((e) => {
  console.error(e.check ?? e.message.slice(0, 200));
  process.exitCode = 1;
});
