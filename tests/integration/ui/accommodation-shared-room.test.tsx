/**
 * The real /accommodation page (server component, content/ files) with the guest session and party-room reads mocked:
 * a room shared with another party says "Sharing with <their occupants> (<their party>)" inside that room's card, and
 * only there.
 */
import { render, screen, within } from "@testing-library/react";
import AccommodationPage from "@/app/(app)/accommodation/page";
import type { GuestProfile, PartyRoom, RoomShare } from "@/lib/types";
import uiJson from "../../../content/ui.json";

const state = vi.hoisted(() => ({ rooms: [] as unknown[], shares: [] as unknown[][] }));

vi.mock("@/lib/session", () => ({
  requireGuest: async (): Promise<GuestProfile> => ({
    id: "g1",
    firstName: "Swaminathan",
    lastName: "Iyer",
    role: "guest",
    invitations: [],
    partyName: "Swaminathan family",
    partySize: 3,
    partyAdults: null,
    partyKids: null,
    arrival: null,
    arrivalSelfArranged: false,
    accommodation: { hotelName: null, stayingOnProperty: true, roomNumber: "214", roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
  }),
}));
vi.mock("@/server/rooms", () => ({ listRooms: async () => [], inventoryByLabel: () => ({}) }));
vi.mock("@/server/party-rooms", () => ({
  getPartyRooms: async () => state.rooms,
  getRoomShares: async () => state.shares,
}));

const room = (over: Partial<PartyRoom>): PartyRoom => ({ roomNumber: null, occupants: null, people: null, extraBed: false, hotelName: null, checkIn: null, checkOut: null, notes: null, room: null, floorNeed: null, separateBeds: false, roomsWith: null, ...over });
const share = (over: Partial<RoomShare>): RoomShare => ({ partyKey: "the karthiks", partyName: "The Karthiks", roomIndex: 0, occupants: null, people: null, ...over });

async function renderPage() {
  render(await AccommodationPage());
  return screen.getAllByTestId("party-room");
}

describe("/accommodation: shared rooms", () => {
  it("each room card says who from another party shares it (only that room)", async () => {
    state.rooms = [room({ roomNumber: "212", occupants: "Parents", people: 2 }), room({ roomNumber: "214", occupants: "Swaminathan", people: 1 })];
    state.shares = [[], [share({ occupants: "Karthik", people: 1 })]];
    const [parents, own] = await renderPage();
    expect(own).toHaveAttribute("data-own", "true");
    expect(within(own).getByTestId("room-shared")).toHaveTextContent("Sharing with Karthik (The Karthiks)");
    expect(uiJson.accommodation.sharingWith).toBe("Sharing with {who}");
    expect(within(parents).queryByTestId("room-shared")).toBeNull();
    // Only the occupants + party name of the other entry: never its people count or other details.
    expect(own.textContent).toBe("Room 214Your roomSwaminathanSharing with Karthik (The Karthiks)1 person");
  });

  it("several other parties are listed; an entry without occupants shows its party name", async () => {
    state.rooms = [room({ roomNumber: "214", occupants: "Swaminathan" })];
    state.shares = [[share({ occupants: "Karthik" }), share({ partyKey: "the iyers", partyName: "The Iyers" })]];
    const [own] = await renderPage();
    expect(within(own).getByTestId("room-shared")).toHaveTextContent("Sharing with Karthik (The Karthiks); The Iyers");
  });

  it("no shares → no line", async () => {
    state.rooms = [room({ roomNumber: "214", occupants: "Swaminathan" })];
    state.shares = [[]];
    await renderPage();
    expect(screen.queryByTestId("room-shared")).toBeNull();
  });
});
