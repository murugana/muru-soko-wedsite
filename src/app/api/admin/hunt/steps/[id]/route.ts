import { requireAdmin } from "@/server/auth";
import { errorResponse, handle, json, parseBody } from "@/server/http";
import { deleteHuntStep, setHuntQuestion } from "@/server/hunt";
import { huntQuestionSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };
const UUID = /^[0-9a-f-]{36}$/i;

/** `{ question }` (null / empty = not written yet) → HuntAdminView. Works after the codes are printed. */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return errorResponse(404, "That code doesn't exist");
  const parsed = await parseBody(req, huntQuestionSchema);
  if (!parsed.ok) return parsed.response;
  return json(await setHuntQuestion(id.toLowerCase(), parsed.data.question));
});

/** Delete the LAST code while nobody has found it → HuntAdminView; 409 otherwise. */
export const DELETE = handle(async (req: Request, ctx: Ctx) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const { id } = await ctx.params;
  if (!UUID.test(id)) return errorResponse(404, "That code doesn't exist");
  return json(await deleteHuntStep(id.toLowerCase()));
});
