import { z } from "zod";
import { requireAdmin, secureCookieFor, viewAsCookieHeader, viewAsTarget } from "@/server/auth";
import { errorResponse, handle, json, noContent, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ guestId: z.string().uuid() }).strict();

/**
 * "View as guest" (Admin → Test): POST `{ guestId }` → `200 { guest: { id, firstName, lastName } }` + the
 * `ms_view_as` cookie; guest pages then show exactly what that guest sees, and guest API writes are refused (403)
 * until DELETE (→ 204, cookie cleared). Admins only, browser session only (no API tokens).
 */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req, { allowToken: false });
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, bodySchema);
  if (!parsed.ok) return parsed.response;
  if (parsed.data.guestId === admin.id)
    return errorResponse(400, "That's you — pick another guest", {
      guestId: "Pick another guest",
    });
  const target = await viewAsTarget(admin, parsed.data.guestId);
  if (!target) return errorResponse(404, "Guest not found");
  const res = json({
    guest: {
      id: target.id,
      firstName: target.firstName,
      lastName: target.lastName,
    },
  });
  res.headers.append("set-cookie", viewAsCookieHeader(target.id, { secure: secureCookieFor(req) }));
  res.headers.set("cache-control", "no-store");
  return res;
});

export const DELETE = handle(async (req: Request) => {
  const admin = await requireAdmin(req, { allowToken: false });
  if (admin instanceof Response) return admin;
  return noContent([
    ["set-cookie", viewAsCookieHeader(null, { secure: secureCookieFor(req) })],
    ["cache-control", "no-store"],
  ]);
});
