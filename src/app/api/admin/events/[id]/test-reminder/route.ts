import { sendTestReminder } from "@/server/admin-tools";
import { requireAdmin } from "@/server/auth";
import { getEventByIdDb, isUuid } from "@/server/events";
import { errorResponse, handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Preview this event's reminder on the calling admin's own devices (does not mark it sent). */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const { id } = await ctx.params;
  const event = isUuid(id) ? await getEventByIdDb(id) : null;
  if (!event) return errorResponse(404, "Event not found");
  return json({ result: await sendTestReminder(admin.id, event) });
});
