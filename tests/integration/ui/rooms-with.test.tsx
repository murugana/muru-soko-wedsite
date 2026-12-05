/** Adults / kids in a party: admin guest form, guest table columns, Guests list + By party, guest /accommodation line. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestForm } from "@/components/admin/GuestAdmin";
import { GuestTable } from "@/components/admin/GuestTable";
import type { GuestRecord, GuestUpsertResponse } from "@/lib/types";
import { resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const bodyOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);
const CREATED: GuestUpsertResponse = { dryRun: false, results: [{ index: 0, action: "create", guestId: "g1", login: null }], summary: { created: 1, updated: 0, unchanged: 0, errors: 0 } };

const guest = (over: Partial<GuestRecord> = {}): GuestRecord => ({
  id: "g1",
  firstName: "Asha",
  lastName: "Raman",
  role: "guest",
  invitations: [],
  partyName: "The Ramans",
  partySize: 4,
  partyAdults: 2,
  partyKids: 2,
  accommodation: { hotelName: null, stayingOnProperty: true, room: null, checkIn: null, checkOut: null, notes: null },
  arrival: null,
  arrivalSelfArranged: false,
  phone: "+919840012345",
  createdAt: "2026-11-01T00:00:00Z",
  lastLoginAt: null,
  pushSubscriptions: 0,
  ...over,
});


describe("Room needs: shares a room with", () => {
  it("guest table: the Rooms with cell is a dropdown of real guests; ticking sends their names", async () => {
    const user = userEvent.setup();
    const guests = [guest(), guest({ id: "g2", firstName: "Madhuri", lastName: "Popuri", phone: "+1", partyName: "Popuri" }), guest({ id: "g3", firstName: "Anu", lastName: "Rao", phone: "+2", partyName: "Rao" })];
    render(<GuestTable guests={guests} />);
    await user.click(screen.getByRole("button", { name: /Load existing guests/ }));
    const rows = await screen.findAllByTestId("guest-table-row");
    const asha = rows.findIndex((r) => (r.querySelector('td[data-field="firstName"] input') as HTMLInputElement).value === "Asha");
    const cellLabel = `Row ${asha + 1} · Rooms with`;
    await user.click(within(rows[asha].querySelector('td[data-field="roomsWith"]') as HTMLElement).getByText("Choose…"));
    const list = screen.getByRole("group", { name: `${cellLabel}: guests` });
    // Only other guests are offered; the filter narrows the list.
    expect(within(list).getAllByRole("checkbox").map((c) => c.parentElement!.textContent)).toEqual(["Anu Rao", "Madhuri Popuri"]);
    await user.type(within(list).getByLabelText(`${cellLabel}: filter`), "madh");
    expect(within(list).getAllByRole("checkbox")).toHaveLength(1);
    await user.click(within(list).getByRole("checkbox", { name: "Madhuri Popuri" }));
    expect(rows[asha].querySelector('td[data-field="roomsWith"]')).toHaveTextContent("Madhuri Popuri");

    fetchMock.mockResolvedValueOnce(reply({ dryRun: true, results: rows.map((_, index) => ({ index, action: "unchanged", login: null })), summary: { created: 0, updated: 0, unchanged: 3, errors: 0 } }));
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    expect(bodyOf(0).guests.find((g: { id: string }) => g.id === "g1")).toEqual({ id: "g1", roomsWith: "Madhuri Popuri" });
  });

  it("guest form: chips from the guest list; free text isn't added; saved as guest ids", async () => {
    const user = userEvent.setup();
    const guests = [guest(), guest({ id: "g2", firstName: "Madhuri", lastName: "Popuri", phone: "+1", partyName: "Popuri" })];
    fetchMock.mockResolvedValue(reply({ dryRun: false, results: [{ index: 0, action: "update", guestId: "g1", login: null }], summary: { created: 0, updated: 1, unchanged: 0, errors: 0 } }));
    render(<GuestForm guest={guests[0]} guests={guests} />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    const input = screen.getByLabelText("Shares a room with (other guests)");
    await user.type(input, "Someone Else{Enter}");
    expect(screen.getByText("Pick a guest from the list")).toBeInTheDocument();
    expect(screen.queryAllByTestId("rooms-with-chip")).toHaveLength(0);
    await user.clear(input);
    await user.type(input, "Madhuri Popuri");
    expect(screen.getAllByTestId("rooms-with-chip").map((c) => c.textContent)).toEqual(["Madhuri Popuri×"]);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(bodyOf(0).guests[0]).toMatchObject({ id: "g1", roomsWith: ["g2"] });
  });
});
