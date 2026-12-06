/**
 * The real /accommodation page (server component, content/ files) with the guest session, room list and guest list
 * mocked: the guest's room comes from the room list; "Sharing with" lists the other guests in it (any party), and a
 * room card names guests of other parties in that room — only there.
 */
import { render, screen, within } from "@testing-library/react";
import AccommodationPage from "@/app/(app)/accommodation/page";
import type { GuestProfile, Room } from "@/lib/types";
import uiJson from "../../../content/ui.json";

type G = { id: string; firstName: string; lastName: string; partyName: string | null; kid?: boolean; accommodation: { hotelName: string | null; stayingOnProperty: boolean; room: string | null; checkIn: string | null; checkOut: string | null } };
const state = vi.hoisted(() => ({ rooms: [] as unknown[], guests: [] as unknown[] }));

const me: GuestProfile = {
  id: "g1",
  firstName: "Swaminathan",
  lastName: "Iyer",
  role: "guest",
  invitations: [],
  partyName: "Swaminathan family",
  partySize: 3,
  partyAdults: 3,
  partyKids: 0,
  arrival: null,
  arrivalSelfArranged: false,
  accommodation: { hotelName: null, stayingOnProperty: true, room: "2", checkIn: null, checkOut: null, notes: null },
};
vi.mock("@/lib/session", () => ({ requireGuest: async () => me }));
vi.mock("@/server/rooms", () => ({ listRooms: async () => state.rooms }));
vi.mock("@/server/services", () => ({ listHotels: async () => [], listGuests: async () => state.guests }));

const room = (label: string, over: Partial<Room> = {}): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBeds: 0, extraBedNeeded: null, maxAdults: 2, roomNumber: null, notes: null, ...over });
const guest = (id: string, firstName: string, lastName: string, partyName: string | null, roomLabel: string | null): G => ({
  id,
  firstName,
  lastName,
  partyName,
  accommodation: { hotelName: null, stayingOnProperty: true, room: roomLabel, checkIn: null, checkOut: null },
});
const self = guest("g1", "Swaminathan", "Iyer", "Swaminathan family", "2");
const parent = guest("g2", "Lakshmi", "Iyer", "Swaminathan family", "1");

async function renderPage() {
  render(await AccommodationPage());
  return screen.getAllByTestId("party-room");
}

describe("/accommodation: shared rooms", () => {
  it("the guest's room card says who from another party shares it (only that room)", async () => {
    state.rooms = [room("1", { roomNumber: "212" }), room("2", { roomNumber: "214" })];
    state.guests = [self, parent, guest("k1", "Karthik", "Raman", "The Karthiks", "2")];
    const [own, parents] = await renderPage();
    expect(own).toHaveAttribute("data-own", "true");
    expect(within(own).getByTestId("room-shared")).toHaveTextContent("Sharing with Karthik Raman (The Karthiks)");
    expect(uiJson.accommodation.sharingWith).toBe("Sharing with {who}");
    expect(within(parents).queryByTestId("room-shared")).toBeNull();
    expect(parents).toHaveAttribute("data-room-number", "212");
  });

  it("several guests of other parties are listed; a guest whose party is their own name shows just the name", async () => {
    state.rooms = [room("2", { roomNumber: "214", maxAdults: 4 })];
    state.guests = [self, guest("k1", "Karthik", "Raman", "The Karthiks", "2"), guest("m1", "Madhuri", "Popuri", "Madhuri Popuri", "2")];
    const [own] = await renderPage();
    expect(within(own).getByTestId("room-shared")).toHaveTextContent("Sharing with Karthik Raman (The Karthiks); Madhuri Popuri");
  });

  it("nobody else in the room → no line", async () => {
    state.rooms = [room("2", { roomNumber: "214" })];
    state.guests = [self];
    await renderPage();
    expect(screen.queryByTestId("room-shared")).toBeNull();
  });
});
