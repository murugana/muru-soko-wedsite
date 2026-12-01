import { requireGuest } from "@/server/auth";
import { listEventsForGuestDb } from "@/server/events";
import { handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  return json({ events: await listEventsForGuestDb(guest) });
});
