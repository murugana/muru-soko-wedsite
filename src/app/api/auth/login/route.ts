import { clientIp, login, roleCookieHeader, secureCookieFor, sessionCookieHeader, viewAsCookieHeader } from "@/server/auth";
import { datesCookieHeader, datesDisplayFor, stayCookieHeader, stayHintForEvents } from "@/server/guest-dates";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { hasHuntProgress, huntCookieHeader } from "@/server/hunt";
import { listEventsForGuest } from "@/server/services";
import { loginSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const parsed = await parseBody(req, loginSchema);
  if (!parsed.ok) return parsed.response;
  const result = await login(parsed.data.lastName, parsed.data.phoneLast4, clientIp(req));
  if (!result.ok) return errorResponse(result.status, result.error);
  const secure = secureCookieFor(req);
  const headers: [string, string][] = [
    ["set-cookie", sessionCookieHeader(result.token, { secure })],
    ["set-cookie", roleCookieHeader(result.guest.role, { secure })],
    ["set-cookie", viewAsCookieHeader(null, { secure })],
  ];
  // UI-only hints for pre-built pages: the guest's own date range for the static header (e.g. Dec 8 – 10 for
  // Mehendi invitees) and whether they stay at the resort (/transport).
  try {
    const events = await listEventsForGuest(result.guest);
    headers.push(["set-cookie", datesCookieHeader(await datesDisplayFor(events), { secure })]);
    headers.push(["set-cookie", stayCookieHeader(stayHintForEvents(result.guest, events), { secure })]);
  } catch (err) {
    console.error("[login] could not work out the guest's dates / stay; pages show the defaults", err);
  }
  // "Treasure hunt" in the menu once they've started it.
  try {
    headers.push(["set-cookie", huntCookieHeader(await hasHuntProgress(result.guest.id), { secure })]);
  } catch (err) {
    console.error("[login] could not check the treasure hunt", err);
  }
  return json({ guest: result.guest }, { status: 200, headers });
});
