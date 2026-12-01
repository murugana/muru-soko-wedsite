import { sendTestPush } from "@/server/admin-tools";
import { requireAdmin } from "@/server/auth";
import { handle, json } from "@/server/http";

export const dynamic = "force-dynamic";

/** Send a test push to the calling admin's own devices only. */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  return json({ result: await sendTestPush(admin.id) });
});
