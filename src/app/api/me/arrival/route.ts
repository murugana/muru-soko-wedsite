import { getArrivalResponse, setArrival } from "@/server/arrival";
import { notifyAdminsOfArrivalChange } from "@/server/arrival-notify";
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
 * `{ flightNumber, arrivalAt }` (UTC ISO), or both null to clear, or `{ selfArranged }` → ArrivalResponse.
 * When the guest's own answer really changed, every admin is notified ("arrival-update") after the save; a failure
 * there is logged and never fails the guest's save.
 */
export const PUT = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, arrivalSchema);
  if (!parsed.ok) return parsed.response;
  const before = await getArrivalResponse(guest.id);
  const data = await setArrival(guest.id, parsed.data);
  if (!data) return errorResponse(401, "Please log in");
  if (before) {
    await notifyAdminsOfArrivalChange(guest.id, before, data).catch((err) =>
      console.error("[arrival-update] admin notification failed:", (err as Error)?.message ?? err),
    );
  }
  return json(data);
});
