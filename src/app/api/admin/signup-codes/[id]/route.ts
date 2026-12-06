import { requireAdmin } from "@/server/auth";
import { errorResponse, handle, json, noContent, parseBody } from "@/server/http";
import { deleteSignupCode, updateSignupCode } from "@/server/signup-codes";
import { signupCodePatchSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f-]{36}$/i;

/** `{ label?, invitations?, active? }` → `{ code: SignupCode }`. Switching a code off stops new sign-ups with it. */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return errorResponse(404, "No such sign-up code");
  const parsed = await parseBody(req, signupCodePatchSchema);
  if (!parsed.ok) return parsed.response;
  return json({ code: await updateSignupCode(id.toLowerCase(), parsed.data) });
});

/** Delete a code nobody joined with → 204; 409 once someone has (switch it off instead). */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return errorResponse(404, "No such sign-up code");
  await deleteSignupCode(id.toLowerCase());
  return noContent();
});
