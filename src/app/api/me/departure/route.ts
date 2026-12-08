import { requireGuest } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { setDeparture } from "@/server/party";
import { departureSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/**
 * `{ leaveAt, departureFlight, departureAt }` (IST wall clock or ISO; null clears; flight + time go together), with
 * `applyTo` (guest ids in the party; omitted = just the guest) → PartyView. Admins + managers get the usual
 * "guest-change" notice; other members whose details changed get "party-update".
 */
export const PUT = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, departureSchema);
  if (!parsed.ok) return parsed.response;
  return json(await setDeparture(guest, parsed.data));
});
