import { clearSessionCookieHeader, secureCookieFor } from "@/server/auth";
import { noContent } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(req: Request): Promise<Response> {
  return noContent({ "set-cookie": clearSessionCookieHeader({ secure: secureCookieFor(req) }), "cache-control": "no-store" });
}
