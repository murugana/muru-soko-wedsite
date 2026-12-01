import { requireAdmin } from "@/server/auth";
import { importGuestsCsv } from "@/server/guests";
import { handle, json, parseBody } from "@/server/http";
import { importSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, importSchema);
  if (!parsed.ok) return parsed.response;
  return json(await importGuestsCsv(parsed.data.csv));
});
