import "server-only";
import { partyKey } from "@/lib/arrival";
import { mateText, ownStay, partyStay, roomMates, type StayGuest } from "@/lib/party-stay";
import { resortHotelName } from "@/lib/rooms";
import { listRooms } from "./rooms";
import { listGuests, listHotels } from "./services";

/**
 * Everything about a guest's stay, from cached data (no extra database work on repeat visits): the room list, the
 * hotel list, the guest's own stay ("prime": their room's hotel, number and floor), who shares their room, and the rest
 * of their party grouped by hotel (src/lib/party-stay.ts). Other guests come from the cached guest list; only names,
 * parties and rooms are used — never phones or logins.
 */
export async function getGuestStay(guest: StayGuest & { partyName: string | null }, resortName: string) {
  const [rooms, hotels, everyone] = await Promise.all([listRooms(), listHotels(), listGuests()]);
  const resortHotel = resortHotelName(everyone, resortName);
  const key = partyKey(guest.partyName);
  const members = key ? everyone.filter((g) => partyKey(g.partyName) === key) : [];
  const own = ownStay(guest, rooms, resortHotel, everyone);
  const mates = roomMates(guest, everyone);
  return {
    hotels,
    own,
    /** "Sharing with": the other guests in the guest's room. */
    sharingWith: mates.length ? mateText(mates) : null,
    party: partyStay(guest, members, everyone, rooms, resortHotel),
  };
}
