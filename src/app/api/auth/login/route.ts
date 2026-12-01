import { clientIp, login, roleCookieHeader, secureCookieFor, sessionCookieHeader } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { loginSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const parsed = await parseBody(req, loginSchema);
  if (!parsed.ok) return parsed.response;
  const result = await login(parsed.data.lastName, parsed.data.phoneLast4, clientIp(req));
  if (!result.ok) return errorResponse(result.status, result.error);
  const secure = secureCookieFor(req);
  return json(
    { guest: result.guest },
    {
      status: 200,
      headers: [
        ["set-cookie", sessionCookieHeader(result.token, { secure })],
        ["set-cookie", roleCookieHeader(result.guest.role, { secure })],
      ],
    },
  );
});
