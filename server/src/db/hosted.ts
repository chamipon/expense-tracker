import mongoose from "mongoose";

let connecting: Promise<typeof mongoose> | undefined;
export async function connect() {
  const uri = process.env.MONGODB_URI;
  const dbName = process.env.HEARTH_DB;
  if (!uri || !dbName || !/^hearth[a-z0-9_-]*$/i.test(dbName))
    throw Error("Missing Hearth database configuration.");
  if (mongoose.connection.readyState === 1) return;
  connecting ??= mongoose
    .connect(uri, { dbName, maxPoolSize: 5, serverSelectionTimeoutMS: 7000 })
    .finally(() => {
      connecting = undefined;
    });
  await connecting;
}
