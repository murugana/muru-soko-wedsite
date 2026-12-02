import { createApiToken, listApiTokens } from "@/server/api-tokens";
import { requireAdmin } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { apiTokenCreateSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

// Token management needs the admin's browser session: a token can't list or mint tokens.

export const GET = handle(async (req: Request) => {
  const admin = await requireAdmin(req, { allowToken: false });
  if (admin instanceof Response) return admin;
  return json({ tokens: await listApiTokens() });
});

/** → 201 `{ token: ApiTokenRecord, secret }` — the secret is returned this once and never again. */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req, { allowToken: false });
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, apiTokenCreateSchema);
  if (!parsed.ok) return parsed.response;
  return json(await createApiToken(admin.id, parsed.data.name), 201);
});
