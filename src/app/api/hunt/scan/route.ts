import { requireGuest } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { scanHuntCode } from "@/server/hunt";
import { huntScanSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/**
 * A QR code was scanned (/hunt/<token>): `{ token }` → HuntScanResult `{ outcome, view }`. Only the next code in order
 * moves the player on; anything else changes nothing (see src/server/hunt.ts). View-as: 403 (read-only).
 */
export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, huntScanSchema);
  if (!parsed.ok) return parsed.response;
  return json(await scanHuntCode(guest, parsed.data.token));
});
