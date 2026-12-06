import { clientIp, roleCookieHeader, secureCookieFor, sessionCookieHeader, viewAsCookieHeader } from "@/server/auth";
import { datesCookieHeader, datesDisplayFor, stayCookieHeader, stayHintForEvents } from "@/server/guest-dates";
import { handle, json, parseBody } from "@/server/http";
import { listEventsForGuest } from "@/server/services";
import { joinWithCode } from "@/server/signup-codes";
import { joinSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/**
 * /join: `{ code, firstName, lastName, phone, partyName }` → 201 `{ guest }` + the session cookies (logged in straight
 * away, like /api/auth/login). 400 `issues.code` bad / switched-off code, 409 `issues.loginInstead` already on the
 * list, 409 `issues.partyName` party name taken, 429 too many wrong codes.
 */
export const POST = handle(async (req: Request) => {
  const parsed = await parseBody(req, joinSchema);
  if (!parsed.ok) return parsed.response;
  const { guest, token } = await joinWithCode(parsed.data, clientIp(req));
  const secure = secureCookieFor(req);
  const headers: [string, string][] = [
    ["set-cookie", sessionCookieHeader(token, { secure })],
    ["set-cookie", roleCookieHeader(guest.role, { secure })],
    ["set-cookie", viewAsCookieHeader(null, { secure })],
  ];
  try {
    const events = await listEventsForGuest(guest);
    headers.push(["set-cookie", datesCookieHeader(await datesDisplayFor(events), { secure })]);
    headers.push(["set-cookie", stayCookieHeader(stayHintForEvents(guest, events), { secure })]);
  } catch (err) {
    console.error("[join] could not work out the guest's dates / stay; pages show the defaults", err);
  }
  return json({ guest }, { status: 201, headers });
});
