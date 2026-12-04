import { requireAdmin } from "@/server/auth";
import { createGuest, listGuestsDb } from "@/server/guests";
import { handle, json, parseBody } from "@/server/http";
import { guestCreateSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

// Admins only: guest details (phone numbers, logins, invitations) are never shown to managers.
export const GET = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  return json({ guests: await listGuestsDb() });
});

export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, guestCreateSchema);
  if (!parsed.ok) return parsed.response;
  return json({ guest: await createGuest(parsed.data, admin.id) }, 201);
});
