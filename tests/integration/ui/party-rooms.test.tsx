import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestList } from "@/components/admin/GuestAdmin";
import type { GuestRecord, PartyRoom, PartyRoomsResponse } from "@/lib/types";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const TZ = "Asia/Kolkata";
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });

const base = {
  role: "guest" as const,
  invitations: [],
  phone: "+1",
  createdAt: "2026-11-01T00:00:00Z",
  lastLoginAt: null,
  pushSubscriptions: 0,
  partySize: 6,
  partyAdults: null,
  partyKids: null,
  arrival: null,
  arrivalSelfArranged: false,
  accommodation: { hotelName: null, stayingOnProperty: true, roomNumber: null, roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
};
const GUESTS: GuestRecord[] = [
  { ...base, id: "a", firstName: "Ram", lastName: "Sharma", partyName: "The Sharma family", accommodation: { ...base.accommodation, roomNumber: "214" } },
  { ...base, id: "b", firstName: "Raghavan", lastName: "Sharma", partyName: "the sharma family" },
  { ...base, id: "c", firstName: "Asha", lastName: "Iyer", partyName: "The Iyers" },
];
const ROOM: PartyRoom = { roomNumber: "214", occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true, hotelName: null, checkIn: null, checkOut: null, notes: null };

const response = (over: Partial<PartyRoomsResponse> = {}): PartyRoomsResponse => ({
  dryRun: true,
  results: [
    {
      index: 0,
      action: "update",
      party: { name: "The Sharma family", key: "the sharma family", members: [] },
      rooms: [
        { index: 0, action: "unchanged", from: ROOM, to: ROOM },
        { index: 1, action: "add", from: null, to: { ...ROOM, roomNumber: null, occupants: "Parents", people: 2, extraBed: false } },
      ],
    },
  ],
  summary: { updated: 1, unchanged: 0, errors: 0, roomsAdded: 1, roomsUpdated: 0, roomsRemoved: 0 },
  ...over,
});

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function openByParty() {
  const user = userEvent.setup();
  render(<GuestList guests={GUESTS} timeZone={TZ} partyRooms={{ "the sharma family": [ROOM] }} />);
  await user.click(screen.getByRole("button", { name: "By party" }));
  const card = (name: string) => screen.getAllByTestId("party-group").find((c) => c.getAttribute("data-party") === name)!;
  return { user, card };
}

describe("party rooms in the admin By party view", () => {
  it("shows a party's rooms, and the members' own rooms while a party has none", async () => {
    const { card } = await openByParty();
    const sharma = card("The Sharma family");
    expect(sharma).toHaveAttribute("data-rooms", "1");
    expect(within(sharma).getByTestId("party-room-line")).toHaveTextContent("Room 214 · Ram, Priya + 2 kids · 4 people · extra bed");
    expect(within(card("The Iyers")).getByText("No party rooms yet.")).toBeInTheDocument();
    expect(within(card("The Iyers")).getByRole("button", { name: "Edit rooms of The Iyers" })).toHaveTextContent("Add rooms");
  });

  it("adds a room: preview (dry run) → Save rooms sends the same list; an edit drops the preview", async () => {
    const { user, card } = await openByParty();
    const sharma = card("The Sharma family");
    await user.click(within(sharma).getByRole("button", { name: "Edit rooms of The Sharma family" }));
    const form = within(sharma).getByTestId("party-rooms-form");
    await waitFor(() => expect(form).toHaveAttribute("data-hydrated", "true"));
    expect(within(form).getByLabelText("Room 1 · Room number")).toHaveValue("214");
    expect(within(form).getByRole("button", { name: "Save rooms" })).toBeDisabled();

    await user.click(within(form).getByRole("button", { name: "Add room" }));
    await user.type(within(form).getByLabelText("Room 2 · Who's in it"), "Parents");
    await user.type(within(form).getByLabelText("Room 2 · People"), "2");
    fetchMock.mockResolvedValueOnce(json(response()));
    await user.click(within(form).getByRole("button", { name: "Preview changes" }));
    expect(await within(form).findByTestId("party-rooms-preview")).toHaveTextContent("Preview: 1 room change.");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/parties/rooms");
    const sent = JSON.parse(init.body);
    expect(sent).toEqual({
      dryRun: true,
      parties: [{ partyName: "The Sharma family", rooms: [{ roomNumber: "214", occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true }, { occupants: "Parents", people: 2 }] }],
    });
    expect(within(form).getAllByTestId("party-room-edit").map((f) => f.getAttribute("data-change"))).toEqual(["unchanged", "add"]);

    // Any edit drops the preview (Save disabled again); preview again, then save.
    await user.type(within(form).getByLabelText("Room 2 · Notes"), "x");
    expect(within(form).queryByTestId("party-rooms-preview")).toBeNull();
    expect(within(form).getByRole("button", { name: "Save rooms" })).toBeDisabled();
    await user.clear(within(form).getByLabelText("Room 2 · Notes"));
    fetchMock.mockResolvedValueOnce(json(response()));
    await user.click(within(form).getByRole("button", { name: "Preview changes" }));
    await within(form).findByTestId("party-rooms-preview");

    fetchMock.mockResolvedValueOnce(json(response({ dryRun: false })));
    await user.click(within(form).getByRole("button", { name: "Save rooms" }));
    expect(await within(form).findByText("Saved the rooms of The Sharma family.")).toBeInTheDocument();
    const saved = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(saved).toEqual({ parties: sent.parties });
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("shows field errors from the procedure and removes rooms", async () => {
    const { user, card } = await openByParty();
    const sharma = card("The Sharma family");
    await user.click(within(sharma).getByRole("button", { name: "Edit rooms of The Sharma family" }));
    const form = within(sharma).getByTestId("party-rooms-form");
    await user.clear(within(form).getByLabelText("Room 1 · People"));
    await user.type(within(form).getByLabelText("Room 1 · People"), "0");
    await user.click(within(form).getByRole("button", { name: "Preview changes" }));
    expect(within(form).getByText(/whole number from 1 to 50/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(within(form).getByRole("button", { name: "Remove room 1" }));
    expect(within(form).queryAllByTestId("party-room-edit")).toHaveLength(0);
    const removal = response({
      results: [{ index: 0, action: "update", party: { name: "The Sharma family", key: "the sharma family", members: [] }, rooms: [{ index: 0, action: "remove", from: ROOM, to: null }] }],
    });
    fetchMock.mockResolvedValueOnce(json(removal));
    await user.click(within(form).getByRole("button", { name: "Preview changes" }));
    expect(await within(form).findByTestId("party-room-removed")).toHaveTextContent("Room 1 will be removed: Room 214");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).parties[0].rooms).toEqual([]);

    const error = response({
      results: [{ index: 0, action: "error", party: null, rooms: [], errors: { partyName: "No guest is in a party called \"X\"" } }],
    });
    await user.click(within(form).getByRole("button", { name: "Add room" }));
    fetchMock.mockResolvedValueOnce(json(error));
    await user.click(within(form).getByRole("button", { name: "Preview changes" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent('No guest is in a party called "X"');
  });
});
