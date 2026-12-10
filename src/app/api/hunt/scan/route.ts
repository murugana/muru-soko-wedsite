import { requireGuest, secureCookieFor } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { huntCookieHeader, scanHuntCode } from "@/server/hunt";
import { huntScanSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/**
 * A QR code was scanned (/hunt/<token>): `{ token }` → HuntScanResult `{ outcome, view }`. Only the next code in order
 * moves the player on; anything else changes nothing (see src/server/hunt.ts). Once they've started, the UI-only
 * `ms_hunt` cookie puts "Treasure hunt" in their menu. View-as: 403 (read-only).
 */
export const POST = handle(async (req: Request) => {
  const guest = await requireGuest(req);
  if (guest instanceof Response) return guest;
  const parsed = await parseBody(req, huntScanSchema);
  if (!parsed.ok) return parsed.response;
  const result = await scanHuntCode(guest, parsed.data.token);
  const headers: [string, string][] = [];
  if (result.view.found > 0) headers.push(["set-cookie", huntCookieHeader(true, { secure: secureCookieFor(req) })]);
  return json(result, { status: 200, headers });
});
