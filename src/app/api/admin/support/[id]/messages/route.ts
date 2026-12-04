import { requireSupportStaff } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { addSupportMessage } from "@/server/support";
import { isUuid, supportMessageSchema } from "@/server/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** An admin / manager replies: `{ body }` → { request }. The creator and everyone who acted on it are notified. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const staff = await requireSupportStaff(req);
  if (staff instanceof Response) return staff;
  const { id } = await ctx.params;
  if (!isUuid(id)) return errorResponse(404, "Support request not found");
  const parsed = await parseBody(req, supportMessageSchema);
  if (!parsed.ok) return parsed.response;
  return json({ request: await addSupportMessage(staff, id, parsed.data.body, { asStaff: true }) });
});
