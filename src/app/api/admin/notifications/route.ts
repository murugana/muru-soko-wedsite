import { parseNotificationQuery } from "@/lib/notification-feed";
import type { AdminNotificationPage } from "@/lib/types";
import { requireAdmin } from "@/server/auth";
import { errorResponse, handle, json } from "@/server/http";
import { listAdminNotificationPage } from "@/server/services";

export const dynamic = "force-dynamic";

/**
 * Every stored notification, newest first, 30 per page: `?guestId=<uuid>&kind=<kind>&before=<nextCursor>&limit=1–100`
 * → `AdminNotificationPage` `{ notifications: AdminNotification[], nextCursor, guest }`. `guestId` = exactly what that
 * guest's inbox shows (same rule); `kind` = one kind. `400` for a bad guestId / kind / cursor / limit, `404` unknown
 * guest. Admin session or admin API token.
 */
export const GET = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = parseNotificationQuery(new URL(req.url).searchParams, { allowFilters: true });
  if (!parsed.ok) return errorResponse(400, "Invalid input", parsed.issues);
  const page: AdminNotificationPage = await listAdminNotificationPage(parsed.query);
  return json(page);
});
