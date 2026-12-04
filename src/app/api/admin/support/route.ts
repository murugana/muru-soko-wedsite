import { requireStaff } from "@/server/auth";
import { errorResponse, handle, json } from "@/server/http";
import { listSupportForStaff } from "@/server/support";
import { supportStatusSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

/** The support queue (admins, managers, admin API token): `?status=open|resolved|all` → { requests }. */
export const GET = handle(async (req: Request) => {
  const staff = await requireStaff(req);
  if (staff instanceof Response) return staff;
  const status = supportStatusSchema.safeParse(new URL(req.url).searchParams.get("status") ?? undefined);
  if (!status.success) return errorResponse(400, "Invalid input", { status: 'Use "open", "resolved" or "all"' });
  return json({ requests: await listSupportForStaff(staff.id, status.data) });
});
