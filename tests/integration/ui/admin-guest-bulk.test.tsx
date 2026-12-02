import { render, screen, waitFor, within, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestBulk, GuestManager } from "@/components/admin/GuestAdmin";
import { ApiTokens } from "@/components/admin/ApiTokens";
import type { ApiTokenRecord, GuestRecord, GuestUpsertResponse } from "@/lib/types";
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
const PASTE = [
  ["firstName", "lastName", "phone", "hotelName", "roomNumber", "tags"].join(T),
  ["Asha", "Raman", "+91 98400 12345", "Fortune Beach Resort, ECR Chennai", "12", "family; vip"].join(T),
  ["", "Guest", "0000", "", "214", ""].join(T),
].join("\n");

const DRY: GuestUpsertResponse = {
  dryRun: true,
  results: [
    {
      index: 0,
      action: "create",
      login: { lastName: "Raman", phoneLast4: "2345" },
      hotel: { name: "Fortune Beach Resort, ECR Chennai", status: "existing" },
      changes: {
        firstName: { from: null, to: "Asha" },
        lastName: { from: null, to: "Raman" },
        phone: { from: null, to: "+91 98400 12345" },
        hotelName: { from: null, to: "Fortune Beach Resort, ECR Chennai" },
        roomNumber: { from: null, to: "12" },
        tags: { from: null, to: ["family", "vip"] },
      },
    },
    { index: 1, action: "update", guestId: "g2", login: { lastName: "Guest", phoneLast4: "0000" }, changes: { roomNumber: { from: "101", to: "214" } } },
  ],
  summary: { created: 1, updated: 1, unchanged: 0, errors: 0 },
};

/** Paste (user.type would interpret tabs as focus moves). */
function paste(text: string) {
  fireEvent.change(screen.getByLabelText("Paste rows from a spreadsheet"), { target: { value: text } });
}

describe("GuestBulk (add or update many guests)", () => {
  it("paste → dry-run preview table → Save sends the same parameters without dryRun", async () => {
    fetchMock.mockResolvedValueOnce(reply(DRY));
    const user = userEvent.setup();
    render(<GuestBulk />);
    paste(PASTE);
    await user.click(screen.getByRole("button", { name: "Preview changes" }));

    const table = await screen.findByTestId("guest-preview");
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/guests/upsert");
    expect(sent).toEqual({
      dryRun: true,
      guests: [
        { firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", hotelName: "Fortune Beach Resort, ECR Chennai", roomNumber: "12", tags: ["family", "vip"] },
        { lastName: "Guest", phone: "0000", roomNumber: "214" },
      ],
    });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Row", "Action", "firstName", "lastName", "phone", "hotelName", "roomNumber", "tags"]);
    const rows = within(table).getAllByTestId("guest-preview-row");
    expect(rows.map((r) => r.getAttribute("data-action"))).toEqual(["create", "update"]);
    expect(within(rows[0]).getByText("Fortune Beach Resort, ECR Chennai")).toBeInTheDocument();
    const room = rows[1].querySelector('[data-field="roomNumber"]')!;
    expect(room).toHaveAttribute("data-changed", "true");
    expect(room).toHaveTextContent("214was: 101");
    expect(rows[1].querySelector('[data-field="firstName"]')).not.toHaveAttribute("data-changed");
    expect(screen.getByTestId("guest-preview-summary")).toHaveTextContent("1 new · 1 to update · 0 unchanged · 0 with errors");

    fetchMock.mockResolvedValueOnce(reply({ ...DRY, dryRun: false }));
    await user.click(screen.getByRole("button", { name: "Save 2 guests" }));
    expect(await screen.findByText("Saved: 1 added · 1 updated · 0 unchanged.")).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ guests: sent.guests });
    expect(nav.refresh).toHaveBeenCalled();
    expect(screen.queryByTestId("guest-preview")).not.toBeInTheDocument();
  });

  it("rows with errors block saving and show their messages", async () => {
    fetchMock.mockResolvedValueOnce(
      reply({
        dryRun: true,
        results: [{ index: 0, action: "error", login: null, errors: { phone: "Phone must contain at least 4 digits" } }],
        summary: { created: 0, updated: 0, unchanged: 0, errors: 1 },
      }),
    );
    const user = userEvent.setup();
    render(<GuestBulk />);
    paste(["firstName\tlastName\tphone", "A\tB\t12"].join("\n"));
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    expect(await screen.findByTestId("guest-preview-errors")).toHaveTextContent("phone: Phone must contain at least 4 digits");
    expect(screen.getByRole("button", { name: "Nothing to save" })).toBeDisabled();
  });

  it("header problems are reported without calling the server; editing the text drops the preview", async () => {
    const user = userEvent.setup();
    render(<GuestBulk />);
    paste("firstName,lastName,phone\nA,B,1234");
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/separated by tabs/);
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(reply(DRY));
    paste(PASTE);
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview");
    paste(PASTE + "\n");
    expect(screen.queryByTestId("guest-preview")).not.toBeInTheDocument();
  });

  it("copies the header row", async () => {
    const user = userEvent.setup(); // (installs its own clipboard stub — replace it after)
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    render(<GuestBulk />);
    await user.click(screen.getByRole("button", { name: "Copy header row" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^firstName\tlastName\tphone\trole\ttags\thotelName\t/));
    expect(screen.getByRole("status")).toHaveTextContent("Header row copied");
  });
});

describe("GuestManager (Edit)", () => {
  const asha: GuestRecord = {
    id: "g1",
    firstName: "Asha",
    lastName: "Raman",
    role: "guest",
    tags: ["family"],
    partyName: null,
    partySize: null,
    accommodation: { hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true, roomNumber: "214", roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
    arrival: null,
    arrivalSelfArranged: false,
    phone: "+919840012345",
    createdAt: "2026-11-01T00:00:00Z",
    lastLoginAt: null,
    pushSubscriptions: 0,
  };

  it("Edit loads the guest into the form; Save sends id + changed fields only", async () => {
    const user = userEvent.setup();
    render(<GuestManager guests={[asha]} />);
    expect(screen.getByRole("heading", { name: "Add a guest" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Asha Raman" }));
    expect(screen.getByRole("heading", { name: "Edit Asha Raman" })).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Edit Asha Raman" });
    expect(within(form).getByLabelText("Room number")).toHaveValue("214");

    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    expect(await within(form).findByRole("status")).toHaveTextContent("No changes to save.");
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      reply({ dryRun: false, results: [{ index: 0, action: "update", guestId: "g1", login: { lastName: "Raman", phoneLast4: "2345" }, changes: { roomNumber: { from: "214", to: "301" } } }], summary: { created: 0, updated: 1, unchanged: 0, errors: 0 } }),
    );
    await user.clear(within(form).getByLabelText("Room number"));
    await user.type(within(form).getByLabelText("Room number"), "301");
    await user.click(within(form).getByRole("button", { name: "Save changes" }));
    expect(await within(form).findByText("Saved Asha Raman.")).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ guests: [{ id: "g1", roomNumber: "301" }] });

    await user.click(screen.getByRole("button", { name: "+ Add instead" }));
    expect(screen.getByRole("heading", { name: "Add a guest" })).toBeInTheDocument();
    expect(screen.getByLabelText("Room number")).toHaveValue("");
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
