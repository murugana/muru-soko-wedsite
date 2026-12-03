import { requireAdmin, requireStaff } from "@/server/auth";
import { handle, json, parseBody } from "@/server/http";
import { listPartyRoomsDb, loadRoomLinksDb, partyRoomsBodySchema, setPartyRooms } from "@/server/party-rooms";

export const dynamic = "force-dynamic";

/**
 * Every party's rooms, read fresh: `{ rooms: { [partyKey]: PartyRoom[] }, shares: { [partyKey]: RoomShare[][] },
 * roomList: RoomListEntry[] }` — `shares` / `roomList` link rooms across parties (same room number at the same hotel).
 * Admin session or admin API token.
 */
export const GET = handle(async (req: Request) => {
  const admin = await requireStaff(req);
  if (admin instanceof Response) return admin;
  const [rooms, links] = await Promise.all([listPartyRoomsDb(), loadRoomLinksDb()]);
  return json({ rooms, shares: links.shares, roomList: links.list });
});

/**
 * The party rooms procedure: `{ parties: { partyName, rooms: PartyRoomInput[] }[], dryRun?: boolean }` →
 * PartyRoomsResponse. Each party's room list is replaced by `rooms`. dryRun → 200 with the per-room diff, nothing
 * written. Otherwise all-or-nothing: any party with an error → 400 and nothing saved.
 * Accepts the admin session cookie or `Authorization: Bearer <admin API token>`.
 */
export const POST = handle(async (req: Request) => {
  const admin = await requireAdmin(req);
  if (admin instanceof Response) return admin;
  const parsed = await parseBody(req, partyRoomsBodySchema);
  if (!parsed.ok) return parsed.response;
  const { response } = await setPartyRooms(parsed.data.parties, { dryRun: parsed.data.dryRun });
  return json(response, !response.dryRun && response.summary.errors > 0 ? 400 : 200);
});
