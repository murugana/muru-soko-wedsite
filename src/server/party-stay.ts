import "server-only";
import { partyKey } from "@/lib/arrival";
import { ownStay, partyStay, type StayGuest } from "@/lib/party-stay";
import { roomKids } from "@/lib/party-rooms";
import { effectiveRoom } from "@/lib/rooms";
import { getPartyRooms, getRoomShares } from "./party-rooms";
import { inventoryByLabel, listRooms } from "./rooms";
import { listGuests, listHotels } from "./services";

/**
 * Everything about a guest's stay, from cached data (no extra database work on repeat visits): their party's rooms
 * (room-list rooms resolved: hotel number, floor, extra beds), shared-room notes, the hotel list, their own stay
 * ("prime") and the rest of their party grouped by hotel (src/lib/party-stay.ts). Party members come from the
 * cached guest list; only names, hotels, rooms and dates are used — never phones or logins.
 */
export async function getGuestStay(guest: StayGuest & { partyName: string | null }, resortName: string) {
  const key = partyKey(guest.partyName);
  const [partyRoomList, shares, listed, hotels, everyone] = await Promise.all([
    getPartyRooms(guest.partyName),
    getRoomShares(guest.partyName),
    listRooms(),
    listHotels(),
    key ? listGuests() : Promise.resolve([]),
  ]);
  const inventory = inventoryByLabel(listed);
  const rooms = partyRoomList.map((r) => effectiveRoom(r, inventory));
  const members = everyone.filter((g) => partyKey(g.partyName) === key);
  return {
    rooms,
    shares,
    hotels,
    own: ownStay(guest, rooms, resortName),
    party: partyStay(guest, rooms, members, resortName),
    /** Kids per party room ("2 adults, 2 kids"): members ticked as kids, by their own room (roomKids). */
    roomKids: rooms.map((_, i) => roomKids(rooms, i, members)),
  };
}
