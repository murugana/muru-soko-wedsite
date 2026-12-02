import { getArrivalResponse, setArrival } from "@/server/arrival";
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

/** `{ flightNumber, arrivalAt }` (UTC ISO), or both null to clear → ArrivalResponse. */
export const PUT = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, arrivalSchema);
  if (!parsed.ok) return parsed.response;
  const data = await setArrival(guest.id, parsed.data);
  return data ? json(data) : errorResponse(401, "Please log in");
});
