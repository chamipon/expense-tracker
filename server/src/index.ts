import "dotenv/config";
import express from "express";
import { connectDatabase } from "./db/mongoose";
import router from "./routes/index";
import { fileRouter } from "./routes/file";

async function start() {
  const app = express();
  app.use(express.json());
  const local = process.argv.includes("--local");
  if (!local) await connectDatabase();
  const api = local ? fileRouter() : router;
  await api.tick();
  setInterval(
    () =>
      api
        .tick()
        .catch((error) =>
          console.error("Could not post recurring expenses", error),
        ),
    60000,
  ).unref();
  app.use(api);
  const port = Number(process.env.PORT || 3001);
  app.listen(port, process.env.API_HOST || "127.0.0.1", () =>
    console.log(
      `Household API on ${port} (${local ? "local file" : "MongoDB"})`,
    ),
  );
}
start();
