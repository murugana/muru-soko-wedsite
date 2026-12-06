import { requireGuest } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { addPartyMember, getPartyView } from "@/server/party";
import { partyMemberAddSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** The guest's party for /party → PartyView. */
export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const view = await getPartyView(guest.id);
  return view ? json(view) : errorResponse(401, "Please log in");
});

/** `{ firstName, lastName, kid?, phone? }` → 201 `{ party: PartyView, addedId }`; 409 when they're already on the list. */
export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, partyMemberAddSchema);
  if (!parsed.ok) return parsed.response;
  return json(await addPartyMember(guest, parsed.data), 201);
});
