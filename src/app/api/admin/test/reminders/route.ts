import { requireAdmin } from "@/server/auth";
import { handle, json } from "@/server/http";
import { runDueReminders } from "@/server/reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Run the reminder check now — exactly what the cron job triggers. Sends any reminders that are due. */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  return json(await runDueReminders(new Date()));
});
