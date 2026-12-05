import { getUi } from "@/lib/content";
import { requireStaff } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { sendArrivalReminder } from "@/server/notifications";
import { arrivalReminderSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/**
 * "Remind missing guests": `{ title?, body?, dryRun? }` → ArrivalReminderResponse. Reaches only the guests of parties
 * with no arrival answer yet; `dryRun: true` lists them without sending. Title/body default to content/ui.json.
 * Admin or manager session, or admin API token (managers may remind guests, but change nothing else).
 */
export const POST = handle(async (req: Request) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, arrivalReminderSchema);
  if (!parsed.ok) return parsed.response;
  const { arrival } = await getUi();
  return json(
    await sendArrivalReminder({
      title: parsed.data.title ?? arrival.reminderTitle,
      body: parsed.data.body ?? arrival.reminderBody,
      dryRun: parsed.data.dryRun,
    }),
  );
});
