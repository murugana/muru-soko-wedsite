import { requireAdmin } from "@/server/auth";
import { errorResponse, handle, json } from "@/server/http";
import { resetHuntPlayer } from "@/server/hunt";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ guestId: string }> };
const UUID = /^[0-9a-f-]{36}$/i;

/** Start a player over (their progress is removed) → HuntAdminView. */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const { guestId } = await ctx.params;
  if (!UUID.test(guestId)) return errorResponse(404, "No such player");
  return json(await resetHuntPlayer(guestId.toLowerCase()));
});
