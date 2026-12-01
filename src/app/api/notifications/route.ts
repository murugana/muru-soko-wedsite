import { requireGuest } from "@/server/auth";
import { handle, json } from "@/server/http";
import { listNotificationsForGuest } from "@/server/notifications";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const limitParam = Number(new URL(req.url).searchParams.get("limit"));
  const limit = Number.isFinite(limitParam) && limitParam > 0 ? Math.min(limitParam, 200) : 50;
  return json({ notifications: await listNotificationsForGuest(guest, limit) });
});
