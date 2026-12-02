import { revokeApiToken } from "@/server/api-tokens";
import { requireAdmin } from "@/server/auth";
import { errorResponse, handle, noContent } from "@/server/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Revoke a token (it stops working immediately). */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req, { allowToken: false });
  if (admin instanceof Response) return admin;
  const ok = await revokeApiToken((await ctx.params).id);
  return ok ? noContent() : errorResponse(404, "Token not found");
});
