import { clientIp, login, roleCookieHeader, secureCookieFor, sessionCookieHeader } from "@/server/auth";
import { datesCookieHeader, datesDisplayForGuest } from "@/server/guest-dates";
import { errorResponse, handle, json, parseBody } from "@/server/http";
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
  ];
  // UI-only: the guest's own date range for the static header (e.g. Dec 8 – 10 for Mehendi invitees).
  try {
    headers.push(["set-cookie", datesCookieHeader(await datesDisplayForGuest(result.guest), { secure })]);
  } catch (err) {
    console.error("[login] could not work out the guest's dates; the header shows the default", err);
  }
  return json({ guest: result.guest }, { status: 200, headers });
});
