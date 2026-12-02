import { requireAdmin } from "@/server/auth";
import { deleteHotel, updateHotel } from "@/server/hotels";
import { errorResponse, handle, json, noContent, parseBody } from "@/server/http";
import { hotelPatchSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, hotelPatchSchema);
  if (!parsed.ok) return parsed.response;
  const hotel = await updateHotel((await ctx.params).id, parsed.data);
  return hotel ? json({ hotel }) : errorResponse(404, "Hotel not found");
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const ok = await deleteHotel((await ctx.params).id);
  return ok ? noContent() : errorResponse(404, "Hotel not found");
});
