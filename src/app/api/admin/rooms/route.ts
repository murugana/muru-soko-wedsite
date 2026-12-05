import { roomPlan } from "@/lib/rooms";
import { requireAdmin, requireStaff } from "@/server/auth";
import { listGuestsDb } from "@/server/guests";
import { handle, json, parseBody } from "@/server/http";
import { listRoomsDb, roomsBodySchema, setRooms } from "@/server/rooms";

export const dynamic = "force-dynamic";

/**
 * The room list, read fresh: `{ rooms: RoomWithGuests[] }` — each room with the guests in it, adults / kids against
 * its maximum occupancy, needs it doesn't meet and "rooms with" it splits. Staff session or admin API token.
 * Guests are put in rooms through the guest upsert procedure (`room`).
 */
export const GET = handle(async (req: Request) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  const [rooms, guests] = await Promise.all([listRoomsDb(), listGuestsDb()]);
  return json({ rooms: roomPlan(rooms, guests) });
});

/**
 * The room list procedure: `{ rooms?: RoomInput[], remove?: string[], dryRun?: boolean }` → RoomsResponse. Each room
 * in `rooms` is created or replaced by label; each label in `remove` is deleted. dryRun → 200 with the per-room diff,
 * nothing written. Otherwise all-or-nothing: any error → 400 and nothing saved.
 */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, roomsBodySchema);
  if (!parsed.ok) return parsed.response;
  const { response } = await setRooms(parsed.data, { dryRun: parsed.data.dryRun });
  return json(response, !response.dryRun && response.summary.errors > 0 ? 400 : 200);
});
