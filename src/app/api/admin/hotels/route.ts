import { requireAdmin, requireStaff } from "@/server/auth";
import { createHotel, listHotelsDb } from "@/server/hotels";
import { handle, json, parseBody } from "@/server/http";
import { hotelCreateSchema } from "@/server/validation";

export const dynamic = "force-dynamic";

export const GET = handle(async (req: Request) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  return json({ hotels: await listHotelsDb() });
});

export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, hotelCreateSchema);
  if (!parsed.ok) return parsed.response;
  return json({ hotel: await createHotel(parsed.data) }, 201);
});
