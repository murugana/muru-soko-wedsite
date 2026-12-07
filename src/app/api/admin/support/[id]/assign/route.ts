import { requireSupportStaff } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { assignSupportRequest } from "@/server/support";
import { isUuid, supportAssignSchema } from "@/server/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * An admin / manager assigns a request: `{ assigneeId }` (an admin or manager) → { request }. Recorded in its History;
 * the new assignee is notified (unless they assigned it to themselves). `400` if the assignee isn't an admin / manager.
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const staff = await requireSupportStaff(req);
  if (staff instanceof Response) return staff;
  const { id } = await ctx.params;
  if (!isUuid(id)) return errorResponse(404, "Support request not found");
  const parsed = await parseBody(req, supportAssignSchema);
  if (!parsed.ok) return parsed.response;
  return json({ request: await assignSupportRequest(staff, id, parsed.data.assigneeId) });
});
