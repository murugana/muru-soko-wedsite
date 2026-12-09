import { requireAdmin } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { addHuntSteps } from "@/server/hunt";
import { huntAddStepsSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** `{ count }` (1–50) → 201 HuntAdminView: that many new codes at the end, with no clue yet. */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, huntAddStepsSchema);
  if (!parsed.ok) return parsed.response;
  return json(await addHuntSteps(parsed.data.count), 201);
});
