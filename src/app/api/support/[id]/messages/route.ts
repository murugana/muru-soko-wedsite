import { requireGuest } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { addSupportMessage } from "@/server/support";
import { isUuid, supportMessageSchema } from "@/server/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** The creator writes in their own request: `{ body }` → { request }. On a resolved request this reopens it. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const { id } = await ctx.params;
  if (!isUuid(id)) return errorResponse(404, "Support request not found");
  const parsed = await parseBody(req, supportMessageSchema);
  if (!parsed.ok) return parsed.response;
  return json({ request: await addSupportMessage(guest, id, parsed.data.body, { asStaff: false }) });
});
