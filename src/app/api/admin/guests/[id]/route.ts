import { requireAdmin } from "@/server/auth";
import { deleteGuest, updateGuest } from "@/server/guests";
import { errorResponse, handle, json, noContent, parseBody } from "@/server/http";
import { guestPatchSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, guestPatchSchema);
  if (!parsed.ok) return parsed.response;
  const id = (await ctx.params).id;
  if (id === admin.id && parsed.data.role !== undefined && parsed.data.role !== "admin") {
    return errorResponse(400, "You can't remove your own admin role", { role: "Ask another admin to do this" });
  }
  const guest = await updateGuest(id, parsed.data, admin.id);
  return guest ? json({ guest }) : errorResponse(404, "Guest not found");
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const id = (await ctx.params).id;
  if (id === admin.id) return errorResponse(400, "You can't delete your own account");
  const ok = await deleteGuest(id, admin.id);
  return ok ? noContent() : errorResponse(404, "Guest not found");
});
