import { requireGuest } from "@/server/auth";
import { handle, noContent } from "@/server/http";
import { finishWelcome } from "@/server/signup-codes";

export const dynamic = "force-dynamic";

/** The welcome questions (/welcome) are done or skipped → 204; the home page stops sending the guest there. */
export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  await finishWelcome(guest.id);
  return noContent();
});
