import { requireGuest } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { editSupportMessage, isSupportStaff } from "@/server/support";
import { isUuid, supportMessageSchema } from "@/server/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string; messageId: string }> };

/**
 * The author edits their own message: `{ body }` → { request }. Used by guests (Help page) and by admins / managers
 * (Admin → Support) for their own replies. A resolution message can't be edited (409); anyone else's message is 404.
 * An admin viewing as a guest can't edit (403, like every write). Admins / managers get the request with its assignee
 * and History (as in Admin → Support).
 */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const { id, messageId } = await ctx.params;
  if (!isUuid(id) || !isUuid(messageId)) return errorResponse(404, "Message not found");
  const parsed = await parseBody(req, supportMessageSchema);
  if (!parsed.ok) return parsed.response;
  return json({ request: await editSupportMessage(guest, id, messageId, parsed.data.body, { asStaff: isSupportStaff(guest.role) }) });
});
