import { after } from "next/server";
import { requireGuest } from "@/server/auth";
import { handle, json, noContent, parseBody } from "@/server/http";
import { sendPushBacklog } from "@/server/notifications";
import { claimPushBacklog, deleteSubscription, saveSubscription } from "@/server/push";
import { pushSubscribeSchema, pushUnsubscribeSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, pushSubscribeSchema);
  if (!parsed.ok) return parsed.response;
  const sub = parsed.data.subscription;
  await saveSubscription(guest.id, sub, req.headers.get("user-agent")?.slice(0, 500) ?? null);
  // The first time this guest turns notifications on, push them what they missed (their inbox so far) — once.
  if (await claimPushBacklog(guest.id)) {
    const send = () =>
      sendPushBacklog(guest, sub).then(
        () => undefined,
        (err) => console.warn("[push] backlog failed:", (err as Error)?.message ?? err),
      );
    try {
      after(send); // after the response, so turning notifications on stays quick
    } catch {
      await send(); // outside a request scope (tests)
    }
  }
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
