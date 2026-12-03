import { z } from "zod";
import { readCookie, requireAdmin, secureCookieFor, VIEW_AS_COOKIE, viewAsCookieHeader, viewAsTarget } from "@/server/auth";
import { listGuests } from "@/server/services";
import { errorResponse, handle, json, noContent, parseBody } from "@/server/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ guestId: z.string().uuid() }).strict();

/**
 * "View as guest" (the admin-only panel at the bottom of every page, `AdminViewAs`): GET → `{ guests, current }`
 * (every other guest to pick from, and who the admin is viewing as now, or null); POST `{ guestId }` → `200 { guest: { id, firstName, lastName } }` + the
 * `ms_view_as` cookie; guest pages then show exactly what that guest sees, and guest API writes are refused (403)
 * until DELETE (→ 204, cookie cleared). Admins only, browser session only (no API tokens).
 */
export const GET = handle(async (req: Request) => {
  const admin = await requireAdmin(req, { allowToken: false });
  if (admin instanceof Response) return admin;
  const [all, current] = await Promise.all([listGuests(), viewAsTarget(admin, readCookie(req, VIEW_AS_COOKIE))]);
  const option = (g: { id: string; firstName: string; lastName: string; partyName: string | null }) => ({
    id: g.id,
    name: `${g.firstName} ${g.lastName}`.trim(),
    partyName: g.partyName,
  });
  const res = json({
    guests: all.filter((g) => g.id !== admin.id).map(option).sort((a, b) => a.name.localeCompare(b.name)),
    current: current ? option(current) : null,
  });
  res.headers.set("cache-control", "no-store");
  return res;
});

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
