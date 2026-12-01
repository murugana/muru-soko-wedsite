import { clearSessionCookieHeader } from "@/server/auth";
import { noContent } from "@/server/http";

export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  return noContent({ "set-cookie": clearSessionCookieHeader(), "cache-control": "no-store" });
}
