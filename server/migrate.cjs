const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const mongoose = require("mongoose");
const User = require("./dist/models/user").default;
const {
  default: Household,
  checkSettings,
} = require("./dist/models/household");
const {
  default: Expense,
  assertExpenseBalances,
} = require("./dist/models/expense");
const { Recurring } = require("./dist/schedules");
const { connect } = require("./dist/db/hosted");

function prepare(ledger) {
  const users = new Set(ledger.users.map((u) => u._id));
  const homes = new Set(ledger.households.map((h) => h._id));
  function validateExpense(e) {
    if (
      !homes.has(e.householdId) ||
      !users.has(e.createdBy) ||
      [...e.shares, ...e.payments].some((m) => !users.has(m.userId))
    )
      throw Error("Missing expense reference");
    assertExpenseBalances(e.amountCents, e.payments, e.shares);
  }
  const sets = [
    [User, ledger.users],
    [Household, ledger.households],
    [Expense, ledger.expenses],
    [Recurring, ledger.schedules || []],
  ];
  for (const h of ledger.households) {
    checkSettings(h);
    if (h.members.some((m) => !users.has(m.userId)))
      throw Error("Missing household member");
  }
  for (const e of ledger.expenses) validateExpense(e);
  for (const s of ledger.schedules || []) {
    validateExpense(s.template);
    if (!homes.has(s.householdId) || s.template.householdId !== s.householdId)
      throw Error("Missing schedule household");
  }
  return sets.map(([model, rows]) => {
    const ids = new Set();
    const documents = rows.map((row) => {
      if (!mongoose.isObjectIdOrHexString(row._id) || ids.has(row._id))
        throw Error("Invalid or duplicate record ID");
      ids.add(row._id);
      const document = new model(row);
      if (document.validateSync())
        throw Error("Invalid " + model.modelName + " record");
      return document.toObject({ versionKey: false });
    });
    return { model, documents };
  });
}

async function migrate(ledger, apply) {
  const sets = prepare(ledger);
  for (const { model, documents } of sets)
    console.log(model.collection.name, documents.length);
  if (!apply) {
    console.log("Validated locally. No database writes.");
    return;
  }
  await connect();
  await Promise.all(sets.map(({ model }) => model.init()));
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const { model } of sets) {
        if (
          await model.collection.findOne(
            {},
            { session, projection: { _id: 1 } },
          )
        )
          throw Error("Target already contains data");
      }
      for (const { model, documents } of sets) {
        if (documents.length)
          await model.collection.insertMany(documents, { session });
        if (
          (await model.collection.countDocuments({}, { session })) !==
          documents.length
        )
          throw Error("Record count mismatch");
      }
    });
    console.log("Committed and verified the import.");
  } finally {
    await session.endSession();
  }
}
module.exports = { migrate, prepare };
if (require.main === module) {
  require("dotenv").config({
    path: resolve(__dirname, "../frontend/.env.local"),
    quiet: true,
  });
  const path =
    process.env.LEDGER_FILE || resolve(__dirname, "household.local.json");
  migrate(
    JSON.parse(readFileSync(path, "utf8")),
    process.argv.includes("--apply"),
  )
    .catch((err) => {
      console.error(
        "Import failed.",
        err.name,
        err.code || "",
        err.message === "Target already contains data"
          ? "Choose an empty Hearth database."
          : "Check the source file, database name, connectivity and permissions.",
      );
      process.exitCode = 1;
    })
    .finally(() => mongoose.disconnect());
}
