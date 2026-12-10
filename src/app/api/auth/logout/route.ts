import { clearRoleCookieHeader, clearSessionCookieHeader, secureCookieFor, viewAsCookieHeader } from "@/server/auth";
import { clearDatesCookieHeader, stayCookieHeader } from "@/server/guest-dates";
import { noContent } from "@/server/http";
import { huntCookieHeader } from "@/server/hunt";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  const secure = secureCookieFor(req);
  return noContent([
    ["set-cookie", clearSessionCookieHeader({ secure })],
    ["set-cookie", clearRoleCookieHeader({ secure })],
    ["set-cookie", clearDatesCookieHeader({ secure })],
    ["set-cookie", stayCookieHeader(null, { secure })],
    ["set-cookie", viewAsCookieHeader(null, { secure })],
    ["set-cookie", huntCookieHeader(false, { secure })],
    ["cache-control", "no-store"],
  ]);
}
