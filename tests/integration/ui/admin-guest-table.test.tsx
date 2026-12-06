import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestManager } from "@/components/admin/GuestAdmin";
import { GuestTable } from "@/components/admin/GuestTable";
import { ApiTokens } from "@/components/admin/ApiTokens";
import type { ApiTokenRecord, GuestRecord, GuestUpsertResponse, Room } from "@/lib/types";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const T = "\t";
const HOTEL = "Fortune Beach Resort, ECR Chennai";

const ASHA: GuestRecord = {
  id: "g1",
  firstName: "Asha",
  lastName: "Raman",
  role: "guest",
  invitations: ["mehendi"],
  partyName: null,
  partySize: null,
  partyAdults: null,
  partyKids: null,
  accommodation: { hotelName: HOTEL, stayingOnProperty: true, room: "214", checkIn: null, checkOut: null, notes: null },
  arrival: null,
  arrivalSelfArranged: false,
  phone: "+919840012345",
  createdAt: "2026-11-01T00:00:00Z",
  lastLoginAt: null,
  pushSubscriptions: 0,
};

const DRY: GuestUpsertResponse = {
  dryRun: true,
  results: [
    {
      index: 0,
      action: "create",
      login: { lastName: "Raman", phoneLast4: "2345" },
      hotel: { name: HOTEL, status: "existing" },
      changes: {
        firstName: { from: null, to: "Asha" },
        lastName: { from: null, to: "Raman" },
        phone: { from: null, to: "+91 98400 12345" },
        hotelName: { from: null, to: HOTEL },
        room: { from: null, to: "12" },
        invitations: { from: null, to: ["mehendi", "marriage"] },
      },
    },
    { index: 1, action: "update", guestId: "g2", login: { lastName: "Guest", phoneLast4: "0000" }, changes: { room: { from: "101", to: "214" } } },
  ],
  summary: { created: 1, updated: 1, unchanged: 0, errors: 0 },
};

const cell = (row: number, label: string) => screen.getByLabelText(`Row ${row} · ${label}`) as HTMLInputElement;
const setCell = (row: number, label: string, value: string) => fireEvent.change(cell(row, label), { target: { value } });
/** A paste event carrying `text` (what a spreadsheet puts on the clipboard). Returns false when the default was prevented. */
const pasteInto = (el: HTMLElement, text: string) => fireEvent.paste(el, { clipboardData: { getData: (t: string) => (t === "text/plain" ? text : "") } });
const rowsOf = () => screen.getAllByTestId("guest-table-row");
const bodyOf = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

describe("GuestTable (add guests in a table)", () => {
  it("renders one labelled input per column, three empty rows, headers with help", () => {
    render(<GuestTable hotelNames={[HOTEL]} />);
    const table = screen.getByTestId("guest-table");
    const headers = within(table).getAllByRole("columnheader");
    expect(headers[0]).toHaveTextContent("Row");
    expect(headers[1]).toHaveTextContent("First name");
    expect(headers.map((h) => h.textContent)).toContain("PhoneWith country code; last 4 digits log in. - = no login (e.g. a child)");
    expect(headers.at(-1)).toHaveTextContent("Row actions");
    expect(rowsOf()).toHaveLength(3);
    expect(cell(1, "Role").tagName).toBe("SELECT");
    expect(cell(2, "Separate beds")).toHaveAttribute("type", "checkbox");
    expect(cell(3, "Check-in")).toHaveAttribute("type", "date");
    expect(cell(1, "Lands (IST)")).toHaveAttribute("type", "datetime-local");
    expect(cell(1, "Hotel")).toHaveAttribute("list", "guest-table-hotels");
    expect(cell(1, "Party")).toHaveAttribute("list", "guest-table-parties");
  });

  it("type cells → dry-run preview marks rows and cells → Save sends the same parameters without dryRun", async () => {
    fetchMock.mockResolvedValueOnce(reply(DRY));
    const user = userEvent.setup();
    render(<GuestTable hotelNames={[HOTEL]} />);
    await user.type(cell(1, "First name"), "Asha");
    await user.type(cell(1, "Last name"), "Raman");
    await user.type(cell(1, "Phone"), "+91 98400 12345");
    await user.type(cell(1, "Hotel"), HOTEL);
    await user.type(cell(1, "Room"), "12");
    await user.type(cell(1, "Invitation"), "mehendi, marriage");
    await user.click(cell(1, "At the resort"));
    await user.type(cell(2, "Last name"), "Guest");
    await user.type(cell(2, "Phone"), "0000");
    await user.type(cell(2, "Room"), "214");
    await user.click(screen.getByRole("button", { name: "Preview changes" }));

    await screen.findByTestId("guest-preview-summary");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/guests/upsert");
    const sent = bodyOf(0);
    expect(sent).toEqual({
      dryRun: true,
      guests: [
        { firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", hotelName: HOTEL, stayingOnProperty: true, room: "12", invitations: ["mehendi", "marriage"] },
        { lastName: "Guest", phone: "0000", room: "214" },
      ],
    });
    const rows = rowsOf();
    expect(rows.map((r) => r.getAttribute("data-status"))).toEqual(["create", "update", "none"]);
    expect(within(rows[0]).getByTestId("guest-row-status")).toHaveTextContent("New");
    expect(within(rows[1]).getByTestId("guest-row-status")).toHaveTextContent("Update");
    const room = rows[1].querySelector('td[data-field="room"]')!;
    expect(room).toHaveAttribute("data-changed", "true");
    expect(room).toHaveTextContent("was: 101");
    expect(rows[1].querySelector('td[data-field="firstName"]')).not.toHaveAttribute("data-changed");
    expect(screen.getByTestId("guest-preview-summary")).toHaveTextContent("1 new · 1 to update · 0 unchanged · 0 with errors");

    fetchMock.mockResolvedValueOnce(reply({ ...DRY, dryRun: false }));
    await user.click(screen.getByRole("button", { name: "Save 2 guests" }));
    expect(await screen.findByText("Saved: 1 added · 1 updated · 0 unchanged.")).toBeInTheDocument();
    expect(bodyOf(1)).toEqual({ guests: sent.guests });
    expect(nav.refresh).toHaveBeenCalled();
    // The table starts over.
    expect(rowsOf()).toHaveLength(3);
    expect(cell(1, "Last name")).toHaveValue("");
  });

  it("pasting a spreadsheet block (with header) into a cell fills the grid and adds rows", async () => {
    fetchMock.mockResolvedValueOnce(reply(DRY));
    const user = userEvent.setup();
    render(<GuestTable />);
    const block = [
      ["firstName", "lastName", "phone", "hotelName", "room", "tags", "separateBeds"].join(T),
      ["Asha", "Raman", "+91 98400 12345", HOTEL, "12", "mehendi; marriage", "yes"].join(T),
      ["", "Guest", "0000", "", "214", "", ""].join(T),
      ["Ravi", "Kumar", "5555", "", "", "", "no"].join(T),
      ["Anu", "Kumar", "6666", "", "", "", ""].join(T),
    ].join("\n");
    expect(pasteInto(cell(1, "First name"), block)).toBe(false);
    expect(rowsOf()).toHaveLength(4);
    expect(cell(1, "Hotel")).toHaveValue(HOTEL);
    expect(cell(1, "Invitation")).toHaveValue("mehendi, marriage");
    expect(cell(1, "Separate beds")).toBeChecked();
    expect(cell(2, "Room")).toHaveValue("214");
    expect(cell(4, "First name")).toHaveValue("Anu");
    expect(screen.getByRole("status")).toHaveTextContent("Pasted 4 rows (columns matched by the header row).");

    // Without a header: fills rightwards from the cell, in column order.
    pasteInto(cell(3, "Room"), `301${T}2026-12-09`);
    expect(cell(3, "Room")).toHaveValue("301");
    expect(cell(3, "Check-in")).toHaveValue("2026-12-09");

    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    expect(bodyOf(0).guests).toEqual([
      { firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", hotelName: HOTEL, room: "12", invitations: ["mehendi", "marriage"], separateBeds: true },
      { lastName: "Guest", phone: "0000", room: "214" },
      { firstName: "Ravi", lastName: "Kumar", phone: "5555", room: "301", checkIn: "2026-12-09", separateBeds: false },
      { firstName: "Anu", lastName: "Kumar", phone: "6666" },
    ]);
  });

  it("a single value pastes normally (no grid fill)", () => {
    render(<GuestTable />);
    expect(pasteInto(cell(1, "Accommodation notes"), "Sea view")).toBe(true);
    expect(rowsOf()).toHaveLength(3);
  });

  it("errors are attached to their cell; saving is blocked; editing a cell drops the preview", async () => {
    fetchMock.mockResolvedValueOnce(
      reply({
        dryRun: true,
        results: [
          { index: 0, action: "create", login: { lastName: "Raman", phoneLast4: "1111" }, hotel: { name: "Sea Breeze", status: "new" } },
          { index: 1, action: "error", login: null, errors: { phone: "Phone must contain at least 4 digits", _: "Row problem" } },
        ],
        summary: { created: 1, updated: 0, unchanged: 0, errors: 1 },
      } satisfies GuestUpsertResponse),
    );
    const user = userEvent.setup();
    render(<GuestTable />);
    setCell(1, "First name", "Asha");
    setCell(1, "Last name", "Raman");
    setCell(1, "Phone", "1111");
    setCell(1, "Hotel", "Sea Breeze");
    setCell(3, "First name", "B");
    setCell(3, "Last name", "B");
    setCell(3, "Phone", "12");
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    expect(bodyOf(0).guests).toHaveLength(2);

    const rows = rowsOf();
    expect(rows.map((r) => r.getAttribute("data-status"))).toEqual(["create", "none", "error"]);
    expect(within(rows[0]).getByTestId("hotel-new")).toHaveTextContent("new hotel");
    const phoneTd = rows[2].querySelector('td[data-field="phone"]')!;
    expect(phoneTd).toHaveAttribute("data-error", "true");
    expect(cell(3, "Phone")).toHaveAttribute("aria-invalid", "true");
    expect(cell(3, "Phone")).toHaveAccessibleDescription("Phone must contain at least 4 digits");
    expect(within(rows[2]).getByText("Row problem")).toBeInTheDocument();
    expect(screen.getByTestId("guest-table-errors")).toHaveTextContent("Row 3 · Phone: Phone must contain at least 4 digits");
    expect(screen.getByRole("button", { name: "Save 1 guest" })).toBeDisabled();

    // The error list focuses the cell.
    await user.click(screen.getByRole("button", { name: /Row 3 · Phone/ }));
    expect(cell(3, "Phone")).toHaveFocus();

    // Any edit invalidates the preview.
    setCell(3, "Phone", "1234");
    expect(screen.queryByTestId("guest-preview-summary")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Save/ })).not.toBeInTheDocument();
    expect(rowsOf()[2]).toHaveAttribute("data-status", "none");
  });

  it("a save that fails validation shows the new problems and saves nothing", async () => {
    fetchMock.mockResolvedValueOnce(reply({ dryRun: true, results: [{ index: 0, action: "create", login: null }], summary: { created: 1, updated: 0, unchanged: 0, errors: 0 } }));
    fetchMock.mockResolvedValueOnce(
      reply(
        {
          dryRun: false,
          error: "Nothing was saved: 1 row has errors.",
          results: [{ index: 0, action: "error", login: null, errors: { lastName: "Taken" } }],
          summary: { created: 0, updated: 0, unchanged: 0, errors: 1 },
        },
        400,
      ),
    );
    const user = userEvent.setup();
    render(<GuestTable />);
    setCell(1, "Last name", "A");
    setCell(1, "Phone", "1234");
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await user.click(await screen.findByRole("button", { name: "Save 1 guest" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was saved: 1 row has errors.");
    expect(cell(1, "Last name")).toHaveAttribute("aria-invalid", "true");
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("nothing filled in → message, no request", async () => {
    const user = userEvent.setup();
    render(<GuestTable />);
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Fill in at least one guest first.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keyboard: Enter moves down the column (adding a row at the end); Tab moves along the row", async () => {
    const user = userEvent.setup();
    render(<GuestTable />);
    await user.click(cell(2, "Last name"));
    await user.keyboard("Raman{Enter}");
    expect(cell(3, "Last name")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(rowsOf()).toHaveLength(4);
    expect(cell(4, "Last name")).toHaveFocus();
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(cell(3, "Last name")).toHaveFocus();
    await user.tab();
    expect(cell(3, "Phone")).toHaveFocus();
    expect(fetchMock).not.toHaveBeenCalled(); // Enter never submits the form
  });

  it("Add row, Duplicate row (a new guest with the same details), Remove row", async () => {
    const user = userEvent.setup();
    render(<GuestTable />);
    setCell(1, "Last name", "Raman");
    setCell(1, "Hotel", HOTEL);
    await user.click(screen.getByRole("button", { name: "Add row" }));
    expect(rowsOf()).toHaveLength(4);
    expect(cell(4, "First name")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Duplicate row 1" }));
    expect(rowsOf()).toHaveLength(5);
    expect(cell(2, "Last name")).toHaveValue("Raman");
    expect(cell(2, "Hotel")).toHaveValue(HOTEL);
    expect(cell(2, "First name")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(rowsOf()).toHaveLength(4);
    expect(cell(1, "Last name")).toHaveValue("Raman");
  });

  it("party hint before preview: joins an existing party or starts a new one", () => {
    const existing = [
      { ...ASHA, id: "x1", partyName: "The Iyers" },
      { ...ASHA, id: "x2", partyName: "The Iyers" },
    ];
    render(<GuestTable guests={existing} />);
    setCell(1, "Party", "the iyers");
    expect(rowsOf()[0].querySelector('[data-testid="party-hint"]')).toHaveTextContent("Will join The Iyers (2)");
    setCell(1, "Party", "The Iyerz");
    expect(rowsOf()[0].querySelector('[data-testid="party-hint"]')).toHaveAttribute("data-kind", "new");
  });

  it("Load existing guests: rows carry the id and only changed cells are sent", async () => {
    fetchMock.mockResolvedValueOnce(
      reply({
        dryRun: true,
        results: [{ index: 0, action: "update", guestId: "g1", login: { lastName: "Raman", phoneLast4: "2345" }, changes: { room: { from: "214", to: "301" } } }],
        summary: { created: 0, updated: 1, unchanged: 0, errors: 0 },
      }),
    );
    const user = userEvent.setup();
    render(<GuestTable guests={[ASHA]} />);
    await user.click(screen.getByRole("button", { name: "Load existing guests" }));
    expect(rowsOf()).toHaveLength(1);
    expect(rowsOf()[0]).toHaveAttribute("data-guest-id", "g1");
    expect(cell(1, "Room")).toHaveValue("214");
    expect(cell(1, "At the resort")).toBeChecked();
    setCell(1, "Room", "301");
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    expect(bodyOf(0)).toEqual({ dryRun: true, guests: [{ id: "g1", room: "301" }] });
    // Loading again doesn't duplicate.
    await user.click(screen.getByRole("button", { name: "Load existing guests" }));
    expect(rowsOf()).toHaveLength(1);
  });

  it("copies the header row (the table's column order) and offers the sample sheet", async () => {
    const user = userEvent.setup(); // (installs its own clipboard stub — replace it after)
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<GuestTable example={`firstName${T}lastName`} />);
    await user.click(screen.getByRole("button", { name: "Copy header row" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^firstName\tlastName\tphone\trole\tinvitations\thotelName\t/));
    expect(screen.getByRole("status")).toHaveTextContent("Header row copied");
    expect(screen.getByRole("link", { name: "Download sample" })).toHaveAttribute("download", "guests-sample.tsv");
  });
});

describe("GuestManager (Edit)", () => {
  const room = (label: string): Room => ({ label, hotelName: null, floor: null, bedType: null, extraBeds: 0, extraBedNeeded: null, maxAdults: 2, roomNumber: null, notes: null });
  const asha: GuestRecord = {
    id: "g1",
    firstName: "Asha",
    lastName: "Raman",
    role: "guest",
    invitations: ["mehendi"],
    partyName: null,
    partySize: null,
    partyAdults: null,
    partyKids: null,
    accommodation: { hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true, room: "214", checkIn: null, checkOut: null, notes: null },
    arrival: null,
    arrivalSelfArranged: false,
    phone: "+919840012345",
    createdAt: "2026-11-01T00:00:00Z",
    lastLoginAt: null,
    pushSubscriptions: 0,
  };

  it("Edit loads the guest into the form; Save sends id + changed fields only", async () => {
    const user = userEvent.setup();
    render(<GuestManager guests={[asha]} rooms={[room("214"), room("301")]} />);
    expect(screen.getByRole("heading", { name: "Add a guest" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Asha Raman" }));
    expect(screen.getByRole("heading", { name: "Edit Asha Raman" })).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Edit Asha Raman" });
    expect(within(form).getByLabelText("Room")).toHaveValue("214");

    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    expect(await within(form).findByRole("status")).toHaveTextContent("No changes to save.");
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      reply({ dryRun: false, results: [{ index: 0, action: "update", guestId: "g1", login: { lastName: "Raman", phoneLast4: "2345" }, changes: { room: { from: "214", to: "301" } } }], summary: { created: 0, updated: 1, unchanged: 0, errors: 0 } }),
    );
    await user.selectOptions(within(form).getByLabelText("Room"), "301");
    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    expect(await within(form).findByText("Saved Asha Raman.")).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ guests: [{ id: "g1", room: "301" }] });

    await user.click(screen.getByRole("button", { name: "+ Add instead" }));
    expect(screen.getByRole("heading", { name: "Add a guest" })).toBeInTheDocument();
    expect(screen.getByLabelText("Room")).toHaveValue("");
  });
});

describe("ApiTokens", () => {
  const token: ApiTokenRecord = {
    id: "t1",
    name: "Old script",
    prefix: "mst_abcdefgh",
    owner: { id: "a1", firstName: "Admin", lastName: "Admin" },
    createdAt: "2026-11-01T00:00:00Z",
    lastUsedAt: null,
    revokedAt: null,
  };

  it("creates a token and shows the secret once", async () => {
    const secret = "mst_" + "x".repeat(43);
    fetchMock.mockResolvedValueOnce(reply({ token: { ...token, id: "t2", name: "Claude" }, secret }, 201));
    const user = userEvent.setup();
    render(<ApiTokens tokens={[token]} />);
    await user.click(screen.getByRole("button", { name: "Create token" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Give the token a name");
    await user.type(screen.getByLabelText("Token name"), "Claude");
    await user.click(screen.getByRole("button", { name: "Create token" }));
    expect(await screen.findByTestId("api-token-secret")).toHaveValue(secret);
    expect(screen.getByText(/it will not be shown again/)).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: "Claude" });
    expect(nav.refresh).toHaveBeenCalled();
    expect(screen.getByText(/never used/)).toBeInTheDocument();
  });

  it("revokes after confirmation; revoked tokens have no button", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const user = userEvent.setup();
    render(<ApiTokens tokens={[token, { ...token, id: "t3", name: "Gone", revokedAt: "2026-11-02T00:00:00Z" }]} />);
    expect(screen.queryByRole("button", { name: "Revoke Gone" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Revoke Old script" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/tokens/t1", { method: "DELETE" }));
    expect(nav.refresh).toHaveBeenCalled();
  });
});
