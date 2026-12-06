import { requireGuest } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { removePartyMember, updatePartyMember } from "@/server/party";
import { partyMemberPatchSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** A party member's answers `{ stay, hotelName, attending, needsTransport }` (+ name / kid for members who can't log
 *  in) → PartyView. 404 = not in the guest's party. */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, partyMemberPatchSchema);
  if (!parsed.ok) return parsed.response;
  return json(await updatePartyMember(guest, (await ctx.params).id.toLowerCase(), parsed.data));
});

/** Remove a member who can't log in → PartyView. */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  return json(await removePartyMember(guest, (await ctx.params).id.toLowerCase()));
});
