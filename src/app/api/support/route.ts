import { requireGuest } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { createSupportRequest, listSupportForGuest } from "@/server/support";
import { supportRequestSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** The guest's own support requests (open first), each with its thread → { requests: SupportRequest[] }. */
export const GET = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  return json({ requests: await listSupportForGuest(guest.id) });
});

/** `{ subject, message }` → 201 { request }. Every admin and manager is notified. */
export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, supportRequestSchema);
  if (!parsed.ok) return parsed.response;
  return json({ request: await createSupportRequest(guest, parsed.data) }, 201);
});
