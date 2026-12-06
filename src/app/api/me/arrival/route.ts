import { arrivalStateOf, sameArrivalState } from "@/lib/arrival-summary";
import type { ArrivalResponse } from "@/lib/types";
import { getArrivalResponse, setArrival } from "@/server/arrival";
import { notifyAdminsOfArrivalChange, notifyMembersOfArrivalChange } from "@/server/arrival-notify";
import { requireGuest } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { arrivalSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** The logged-in guest's arrival details + whether their party is covered → ArrivalResponse. */
export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const data = await getArrivalResponse(guest.id);
  return data ? json(data) : errorResponse(401, "Please log in");
});

/**
 * `{ flightNumber, arrivalAt }` (UTC ISO), or both null to clear, or `{ selfArranged }`, with `applyTo` (who in the
 * party it is for) → ArrivalResponse. When an answer really changed, every admin and manager is notified ("arrival-update") after
 * the save — about the guest, or the first other person when the guest's own answer didn't change — and every other
 * party member whose answer changed is told who did it ("arrival-member"). A failure there is logged and never fails
 * the guest's save.
 */
export const PUT = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, arrivalSchema);
  if (!parsed.ok) return parsed.response;
  const before = await getArrivalResponse(guest.id);
  const saved = await setArrival(guest.id, parsed.data);
  if (!saved) return errorResponse(401, "Please log in");
  const data = saved.response;
  if (before) {
    const stateOf = (r: ArrivalResponse, id: string) => r.members.find((m) => m.guestId === id) ?? { arrival: null, selfArranged: false };
    const changed = saved.changed.filter((id) => !sameArrivalState(arrivalStateOf(stateOf(before, id)), arrivalStateOf(stateOf(data, id))));
    const who = changed.includes(guest.id) ? guest.id : changed[0];
    if (who) {
      await notifyAdminsOfArrivalChange(who, stateOf(before, who), stateOf(data, who)).catch((err) =>
        console.error("[arrival-update] admin notification failed:", (err as Error)?.message ?? err),
      );
    }
    const members = changed.filter((id) => id !== guest.id).map((id) => ({ guestId: id, before: stateOf(before, id), after: stateOf(data, id) }));
    await notifyMembersOfArrivalChange(guest.id, members).catch((err) =>
      console.error("[arrival-member] party notification failed:", (err as Error)?.message ?? err),
    );
  }
  return json(data);
});
