import { requireGuest } from "@/server/auth";
import { handle, json } from "@/server/http";
import { getHuntView } from "@/server/hunt";

export const dynamic = "force-dynamic";

/** The logged-in player's treasure hunt → HuntView (progress and current clue). */
export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  return json(await getHuntView(guest));
});
