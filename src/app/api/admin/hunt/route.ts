import { requireAdmin, requireStaff } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { getHuntAdminView, updateHuntSettings } from "@/server/hunt";
import { huntSettingsSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** Admin → Hunt: settings, codes (with clues) and players → HuntAdminView. Admins and managers. */
export const GET = handle(async (req: Request) => {
  const staff = await requireStaff(req);
  if (staff instanceof Response) return staff;
  return json(await getHuntAdminView());
});

/** `{ open?, signupCodeId? }` → HuntAdminView. Admins only. */
export const PATCH = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, huntSettingsSchema);
  if (!parsed.ok) return parsed.response;
  return json(await updateHuntSettings(parsed.data));
});
