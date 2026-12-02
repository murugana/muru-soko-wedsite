import { parseNotificationQuery } from "@/lib/notification-feed";
import type { NotificationPage } from "@/lib/types";
import { requireGuest } from "@/server/auth";
import { errorResponse, handle, json } from "@/server/http";
import { listNotificationPage } from "@/server/services";

export const dynamic = "force-dynamic";

/**
 * The logged-in guest's inbox, one page at a time (newest first, 30 per page): `?before=<nextCursor>&limit=1–100` →
 * `NotificationPage` `{ notifications, nextCursor }`. Only notifications this guest can see (the inbox rule).
 * `400` (`issues.before` / `issues.limit`) for a bad cursor / limit.
 */
export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = parseNotificationQuery(new URL(req.url).searchParams);
  if (!parsed.ok) return errorResponse(400, "Invalid input", parsed.issues);
  const page: NotificationPage = await listNotificationPage(guest, { before: parsed.query.before, limit: parsed.query.limit });
  return json(page);
});
