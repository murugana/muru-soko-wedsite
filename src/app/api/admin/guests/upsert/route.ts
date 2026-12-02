import { requireAdmin } from "@/server/auth";
import { upsertGuests } from "@/server/guest-upsert";
import { handle, json, parseBody } from "@/server/http";
import { guestUpsertBodySchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/**
 * The guest upsert procedure: `{ guests: GuestUpsertInput[], dryRun?: boolean }` → GuestUpsertResponse.
 * dryRun → 200 with the plan, nothing written. Otherwise all-or-nothing: any row with an error → 400 and nothing saved.
 * Accepts the admin session cookie or `Authorization: Bearer <admin API token>`.
 */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, guestUpsertBodySchema);
  if (!parsed.ok) return parsed.response;
  const { response } = await upsertGuests(parsed.data.guests, { dryRun: parsed.data.dryRun, actorId: admin.id });
  return json(response, !response.dryRun && response.summary.errors > 0 ? 400 : 200);
});
