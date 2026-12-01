import { timingSafeEqual } from "node:crypto";
import { errorResponse, handle, json } from "@/server/http";
import { runDueReminders } from "@/server/reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(req: Request, secret: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const GET = handle(async (req: Request) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return errorResponse(503, "CRON_SECRET is not configured");
  if (!authorized(req, secret)) return errorResponse(401, "Unauthorized");
  return json(await runDueReminders(new Date()));
});
