import { requireAdmin, requireStaff } from "@/server/auth";
import { createEvent, listAllEventsDb } from "@/server/events";
import { handle, json, parseBody } from "@/server/http";
import { eventCreateSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  return json({ events: await listAllEventsDb() });
});

export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, eventCreateSchema);
  if (!parsed.ok) return parsed.response;
  const { event } = await createEvent(parsed.data);
  return json({ event }, 201);
});
