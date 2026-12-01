import { requireAdmin } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { broadcast } from "@/server/notifications";
import { notifySchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, notifySchema);
  if (!parsed.ok) return parsed.response;
  const { notification } = await broadcast(parsed.data);
  return json({ notification });
});
