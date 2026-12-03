import { requireAdmin, requireStaff } from "@/server/auth";
import { deleteEvent, getEventByIdDb, updateEvent } from "@/server/events";
import { errorResponse, handle, json, noContent, parseBody } from "@/server/http";
import { eventPatchSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  const event = await getEventByIdDb((await ctx.params).id);
  return event ? json({ event }) : errorResponse(404, "Event not found");
});

export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, eventPatchSchema);
  if (!parsed.ok) return parsed.response;
  const result = await updateEvent((await ctx.params).id, parsed.data);
  return result ? json({ event: result.event }) : errorResponse(404, "Event not found");
});

export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const ok = await deleteEvent((await ctx.params).id);
  return ok ? noContent() : errorResponse(404, "Event not found");
});
