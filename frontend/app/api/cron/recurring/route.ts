import { timingSafeEqual } from "node:crypto";
import { connect } from "@server/db/hosted";
import { scheduler } from "@/server/api";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const received = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from("Bearer " + secret);
  if (
    !secret ||
    secret.length < 16 ||
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  )
    return new Response(null, { status: 401 });
  await connect();
  await scheduler.tick();
  return Response.json({ ok: true });
}
