import { requireGuest } from "@/server/auth";
import { handle, json, noContent, parseBody } from "@/server/http";
import { deleteSubscription, saveSubscription } from "@/server/push";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, pushSubscribeSchema);
  if (!parsed.ok) return parsed.response;
  await saveSubscription(guest.id, parsed.data.subscription, req.headers.get("user-agent")?.slice(0, 500) ?? null);
  return json({ ok: true }, 201);
});

export const DELETE = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, pushUnsubscribeSchema);
  if (!parsed.ok) return parsed.response;
  await deleteSubscription(guest.id, parsed.data.endpoint);
  return noContent();
});
