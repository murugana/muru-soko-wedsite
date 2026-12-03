import { roomsWithParties } from "@/lib/rooms";
import { requireAdmin, requireStaff } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { loadRoomLinksDb } from "@/server/party-rooms";
import { listRoomsDb, roomsBodySchema, setRooms } from "@/server/rooms";

export const dynamic = "force-dynamic";

/**
 * The room list, read fresh: `{ rooms: RoomWithParties[] }` — each room with the party rooms assigned to it.
 * Admin session or admin API token.
 */
export const GET = handle(async (req: Request) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  const [rooms, links] = await Promise.all([listRoomsDb(), loadRoomLinksDb()]);
  return json({ rooms: roomsWithParties(rooms, links.list) });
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
