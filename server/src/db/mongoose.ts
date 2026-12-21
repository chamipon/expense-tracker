import "dotenv/config";
import { requireEnv } from "../helpers/requireEnv";
import mongoose from "mongoose";

export async function connectDatabase() {
  try {
    console.log("Connecting to MongoDB");
    await mongoose.connect(requireEnv("MONGODB_URI"));

    console.log("Connected to MongoDB");
  } catch (error) {
    console.error(
      "MongoDB unavailable. Check MONGODB_URI and network access, or start a separate file ledger with pnpm dev:local.",
      error instanceof Error ? error.name : "",
    );

    process.exit(1);
  }
}
