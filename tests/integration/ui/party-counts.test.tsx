/** Adults / kids in a party: admin guest form, guest table columns, Guests list + By party, guest /accommodation line. */
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestForm, GuestList } from "@/components/admin/GuestAdmin";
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
  accommodation: { hotelName: null, stayingOnProperty: true, roomNumber: null, roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
  arrival: null,
  arrivalSelfArranged: false,
  phone: "+919840012345",
  createdAt: "2026-11-01T00:00:00Z",
  lastLoginAt: null,
  pushSubscriptions: 0,
  ...over,
});

describe("GuestForm: adults and kids", () => {
  async function fillBasics(user: ReturnType<typeof userEvent.setup>) {
    render(<GuestForm />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    await user.type(screen.getByLabelText("First name"), "Asha");
    await user.type(screen.getByLabelText("Last name"), "Raman");
    await user.type(screen.getByLabelText(/^Phone/), "+91 98400 12345");
  }

  it("typing adults and kids fills Number of people and posts all three", async () => {
    fetchMock.mockResolvedValue(reply(CREATED));
    const user = userEvent.setup();
    await fillBasics(user);
    const size = screen.getByLabelText("Number of people in the party");
    await user.type(screen.getByLabelText("Adults in the party"), "2");
    expect(size).toHaveValue(2);
    await user.type(screen.getByLabelText("Kids in the party"), "2");
    expect(size).toHaveValue(4);
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    await screen.findByRole("status");
    expect(bodyOf(0).guests[0]).toMatchObject({ partySize: 4, partyAdults: 2, partyKids: 2 });
  });

  it("only adults → kids 0; a size that doesn't add up is flagged without calling the API", async () => {
    const user = userEvent.setup();
    await fillBasics(user);
    await user.type(screen.getByLabelText("Adults in the party"), "3");
    await user.clear(screen.getByLabelText("Number of people in the party"));
    await user.type(screen.getByLabelText("Number of people in the party"), "5");
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(screen.getByText("Party size must equal adults + kids")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValue(reply(CREATED));
    await user.clear(screen.getByLabelText("Adults in the party"));
    await user.type(screen.getByLabelText("Adults in the party"), "5");
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    await screen.findByRole("status");
    expect(bodyOf(0).guests[0]).toMatchObject({ partySize: 5, partyAdults: 5, partyKids: 0 });
  });

  it("shows the server's error on its field", async () => {
    fetchMock.mockResolvedValue(
      reply(
        { dryRun: false, results: [{ index: 0, action: "error", login: null, errors: { partySize: "Party size must equal adults + kids" } }], summary: { created: 0, updated: 0, unchanged: 0, errors: 1 }, error: "Nothing was saved" },
        400,
      ),
    );
    const user = userEvent.setup();
    await fillBasics(user);
    await user.type(screen.getByLabelText("Adults in the party"), "1");
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(await screen.findByText("Party size must equal adults + kids")).toBeInTheDocument();
    expect(screen.getByTestId("admin-guest-form").querySelector("input[name=partySize]")).toHaveAttribute("aria-invalid", "true");
  });

  it("editing loads the split and sends only what changed", async () => {
    fetchMock.mockResolvedValue(reply({ ...CREATED, results: [{ index: 0, action: "update", guestId: "g1", login: null }] }));
    const user = userEvent.setup();
    render(<GuestForm guest={guest()} />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    expect(screen.getByLabelText("Adults in the party")).toHaveValue(2);
    expect(screen.getByLabelText("Kids in the party")).toHaveValue(2);
    await user.clear(screen.getByLabelText("Kids in the party"));
    await user.type(screen.getByLabelText("Kids in the party"), "1");
    expect(screen.getByLabelText("Number of people in the party")).toHaveValue(3);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("status");
    expect(bodyOf(0).guests[0]).toEqual({ id: "g1", partySize: 3, partyKids: 1 });
  });
});

describe("GuestTable: Adults / Kids columns", () => {
  const cell = (row: number, label: string) => screen.getByLabelText(`Row ${row} · ${label}`) as HTMLInputElement;

  it("has Adults and Kids next to People in party, sends them as numbers and marks their changes", async () => {
    render(<GuestTable />);
    const headers = within(screen.getByTestId("guest-table")).getAllByRole("columnheader").map((h) => h.textContent ?? "");
    const at = headers.findIndex((h) => h.startsWith("People in party"));
    expect(headers[at + 1]).toMatch(/^Adults/);
    expect(headers[at + 2]).toMatch(/^Kids/);
    expect(cell(1, "Adults")).toHaveAttribute("inputmode", "numeric");

    fetchMock.mockResolvedValueOnce(
      reply({
        dryRun: true,
        results: [
          {
            index: 0,
            action: "create",
            login: { lastName: "Raman", phoneLast4: "2345" },
            changes: { firstName: { from: null, to: "Asha" }, partySize: { from: null, to: 4 }, partyAdults: { from: null, to: 2 }, partyKids: { from: null, to: 2 } },
          },
        ],
        summary: { created: 1, updated: 0, unchanged: 0, errors: 0 },
      } satisfies GuestUpsertResponse),
    );
    const user = userEvent.setup();
    fireEvent.change(cell(1, "First name"), { target: { value: "Asha" } });
    fireEvent.change(cell(1, "Last name"), { target: { value: "Raman" } });
    fireEvent.change(cell(1, "Phone"), { target: { value: "+91 98400 12345" } });
    fireEvent.change(cell(1, "Adults"), { target: { value: "2" } });
    fireEvent.change(cell(1, "Kids"), { target: { value: "2" } });
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    expect(bodyOf(0).guests).toEqual([{ firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", partyAdults: 2, partyKids: 2 }]);
    const row = screen.getAllByTestId("guest-table-row")[0];
    expect(row.querySelector('td[data-field="partyAdults"]')).toHaveAttribute("data-changed", "true");
    expect(row.querySelector('td[data-field="partySize"]')).toHaveAttribute("data-changed", "true");
  });

  it("marks a mismatch error on the People in party cell", async () => {
    fetchMock.mockResolvedValueOnce(
      reply({
        dryRun: true,
        results: [{ index: 0, action: "error", login: null, errors: { partySize: "Party size must equal adults + kids" } }],
        summary: { created: 0, updated: 0, unchanged: 0, errors: 1 },
      } satisfies GuestUpsertResponse),
    );
    const user = userEvent.setup();
    render(<GuestTable />);
    fireEvent.change(cell(1, "Last name"), { target: { value: "Raman" } });
    fireEvent.change(cell(1, "Phone"), { target: { value: "2345" } });
    fireEvent.change(cell(1, "People in party"), { target: { value: "5" } });
    fireEvent.change(cell(1, "Adults"), { target: { value: "2" } });
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    expect(bodyOf(0).guests[0]).toMatchObject({ partySize: 5, partyAdults: 2 });
    const size = screen.getAllByTestId("guest-table-row")[0].querySelector('td[data-field="partySize"]')!;
    expect(size).toHaveAttribute("data-error", "true");
    expect(size).toHaveTextContent("Party size must equal adults + kids");
  });

  it("Load existing guests fills the Adults / Kids cells", async () => {
    const user = userEvent.setup();
    render(<GuestTable guests={[guest()]} />);
    await user.click(screen.getByRole("button", { name: /Load existing guests/ }));
    await waitFor(() => expect(cell(1, "Adults")).toHaveValue("2"));
    expect(cell(1, "Kids")).toHaveValue("2");
    expect(cell(1, "People in party")).toHaveValue("4");
  });
});

describe("GuestList: adults and kids", () => {
  it("shows the split on the guest row and on the By party card", async () => {
    const guests = [guest(), guest({ id: "g2", firstName: "Ravi", phone: "+1" }), guest({ id: "g3", firstName: "Old", lastName: "Size", partyName: "The Sizes", partySize: 3, partyAdults: null, partyKids: null })];
    const user = userEvent.setup();
    render(<GuestList guests={guests} timeZone="Asia/Kolkata" />);
    expect(screen.getAllByText("Party: The Ramans · 4 people · 2 adults, 2 kids")).toHaveLength(2);
    expect(screen.getByText("Party: The Sizes · 3 people")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /By party/ }));
    const cards = screen.getAllByTestId("party-group");
    const ramans = cards.find((c) => c.getAttribute("data-party") === "The Ramans")!;
    expect(within(ramans).getByTestId("party-size")).toHaveTextContent("2 on the list · party size 4 (2 adults, 2 kids)");
    expect(within(ramans).getByTestId("party-size")).toHaveAttribute("data-mismatch", "true");
    const sizes = cards.find((c) => c.getAttribute("data-party") === "The Sizes")!;
    expect(within(sizes).queryByTestId("party-split")).toBeNull();
  });
});
