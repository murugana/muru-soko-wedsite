import { requireSupportStaff } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { resolveSupportRequest } from "@/server/support";
import { isUuid, supportResolveSchema } from "@/server/validation";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** An admin / manager resolves a request: `{ resolution }` → { request }; 409 when already resolved. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  const staff = await requireSupportStaff(req);
  if (staff instanceof Response) return staff;
  const { id } = await ctx.params;
  if (!isUuid(id)) return errorResponse(404, "Support request not found");
  const parsed = await parseBody(req, supportResolveSchema);
  if (!parsed.ok) return parsed.response;
  return json({ request: await resolveSupportRequest(staff, id, parsed.data.resolution) });
});
