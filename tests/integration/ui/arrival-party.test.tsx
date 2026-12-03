import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArrivalBanner } from "@/components/ArrivalBanner";
import { ArrivalForm } from "@/components/ArrivalForm";
import { GuestForm, GuestList } from "@/components/admin/GuestAdmin";
import type { ArrivalResponse, GuestRecord } from "@/lib/types";
import { resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const COPY = {
  title: "Your arrival",
  intro: "Tell us your flight.",
  partyDone: "{name} has already added your party's arrival: {flight}.",
  partyDoneSelf: "{name} told us your party will make its own way.",
  saved: "Saved!",
  selfArranged: "You told us you'll make your own way.",
  selfArrangedUndo: "Undo",
  selfArrangedUndone: "Got it. Please add your flight.",
  summaryBy: "Added by {name} · {when}",
  summaryByNoDate: "Added by {name}",
  summaryEdit: "Edit",
  summaryAddOwn: "Flying separately? Add your flight",
  summaryCancel: "Cancel",
};
const TZ = "Asia/Kolkata";
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
const EMPTY: ArrivalResponse = { arrival: null, selfArranged: false, party: { partyName: "The Rams", filled: false, filledBy: null } };

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("ArrivalForm", () => {
  it("loads, validates, then PUTs flight + IST time as UTC", async () => {
    const saved: ArrivalResponse = {
      arrival: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z", updatedAt: "2026-12-01T00:00:00Z" },
      selfArranged: false,
      party: { partyName: "The Rams", filled: true, filledBy: null },
    };
    fetchMock.mockResolvedValueOnce(json(EMPTY)).mockResolvedValueOnce(json(saved));
    const user = userEvent.setup();
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    const section = screen.getByTestId("arrival-details");
    await waitFor(() => expect(section).toHaveAttribute("data-state", "ready"));
    expect(fetchMock.mock.calls[0][0]).toBe("/api/me/arrival");

    await user.click(screen.getByRole("button", { name: "Save arrival details" }));
    expect(screen.getByText("Please enter your flight number.")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.type(screen.getByLabelText(/^Flight number/), "ek 544");
    await user.type(screen.getByLabelText(/^Arrival date/), "2026-12-08");
    await user.type(screen.getByLabelText(/^Landing time/), "03:35");
    await user.click(screen.getByRole("button", { name: "Save arrival details" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved!"));
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe("/api/me/arrival");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    // Saved → the read-only summary replaces the form.
    expect(screen.getByTestId("arrival-summary-flight")).toHaveTextContent("EK 544 · Tue, Dec 8, 3:35 AM IST");
    expect(screen.queryByRole("form", { name: "Arrival details" })).toBeNull();
  });

  it("prefills saved details and says when another party member already added them", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        arrival: null,
        selfArranged: false,
        party: {
          partyName: "The Rams",
          filled: true,
          filledBy: { guestId: "g2", firstName: "Ravi", lastName: "Ram", arrival: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z", updatedAt: null }, selfArranged: false },
        },
      } satisfies ArrivalResponse),
    );
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    expect(await screen.findByTestId("arrival-party-done")).toHaveTextContent(
      "Ravi Ram has already added your party's arrival: QR 528 · Tue, Dec 8, 1:40 AM IST.",
    );
    // The guest can still add their own flight (flying separately): the form opens blank.
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Flying separately? Add your flight" }));
    expect(screen.getByLabelText(/^Flight number/)).toHaveValue("");
    expect(screen.getByLabelText(/^Flight number/)).toHaveFocus();
  });

  it("shows server-side field errors", async () => {
    fetchMock.mockResolvedValueOnce(json(EMPTY)).mockResolvedValueOnce(json({ error: "Invalid input", issues: { arrivalAt: "Please check the arrival date" } }, 400));
    const user = userEvent.setup();
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    await waitFor(() => expect(screen.getByTestId("arrival-details")).toHaveAttribute("data-state", "ready"));
    await user.type(screen.getByLabelText(/^Flight number/), "EK 544");
    await user.type(screen.getByLabelText(/^Arrival date/), "2026-12-08");
    await user.type(screen.getByLabelText(/^Landing time/), "03:35");
    await user.click(screen.getByRole("button", { name: "Save arrival details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Please check your details");
    expect(screen.getByText("Please check the arrival date")).toBeInTheDocument();
  });

  it("reports a load failure and keeps the form disabled", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "Please log in" }, 401));
    render(<ArrivalForm copy={COPY} timeZone={TZ} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't load");
    expect(screen.getByRole("button", { name: "Save arrival details" })).toBeDisabled();
  });
});

describe("ArrivalBanner", () => {
  it("links to the arrival form on /travel", () => {
    render(<ArrivalBanner copy={{ bannerImportant: "Important", bannerTitle: "When do you land?", bannerBody: "Add your flight.", bannerCta: "Add flight details", bannerSelfCta: "We'll get there ourselves", bannerSelfDone: "Noted!" }} />);
    expect(screen.getByTestId("arrival-banner")).toHaveTextContent("When do you land?");
    expect(screen.getByRole("link", { name: "Add flight details" })).toHaveAttribute("href", "/travel#arrival");
  });

  it("is a labelled region marked Important, with both actions side by side in one row", () => {
    render(<ArrivalBanner copy={{ bannerImportant: "Important", bannerTitle: "When do you land?", bannerBody: "Add your flight.", bannerCta: "Add flight details", bannerSelfCta: "We'll get there ourselves", bannerSelfDone: "Noted!" }} />);
    const region = screen.getByRole("region", { name: "Important When do you land?" });
    expect(region).toBe(screen.getByTestId("arrival-banner"));
    expect(region).toHaveClass("notice-banner");
    const actions = within(region).getByTestId("arrival-banner-actions");
    expect(within(actions).getByRole("link", { name: "Add flight details" })).toHaveClass("btn");
    expect(within(actions).getByRole("button", { name: "We'll get there ourselves" })).toHaveClass("btn");
  });
});

describe("admin guests: party fields", () => {
  it("GuestForm posts party name, size and extra bed", async () => {
    fetchMock.mockResolvedValue(
      json({ dryRun: false, results: [{ index: 0, action: "create", guestId: "g1", login: null }], summary: { created: 1, updated: 0, unchanged: 0, errors: 0 } }),
    );
    const user = userEvent.setup();
    render(<GuestForm />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    await user.type(screen.getByLabelText("First name"), "Asha");
    await user.type(screen.getByLabelText("Last name"), "Raman");
    await user.type(screen.getByLabelText(/^Phone/), "+91 98400 12345");
    await user.type(screen.getByLabelText(/^Party name/), "The Raman family");
    await user.type(screen.getByLabelText("Number of people in the party"), "3");
    await user.click(screen.getByLabelText("Extra bed"));
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    await screen.findByRole("status");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).guests[0]).toMatchObject({
      partyName: "The Raman family",
      partySize: 3,
      extraBed: true,
    });
  });

  it("GuestForm rejects an invalid party size", async () => {
    const user = userEvent.setup();
    render(<GuestForm />);
    await user.type(screen.getByLabelText("First name"), "Asha");
    await user.type(screen.getByLabelText("Last name"), "Raman");
    await user.type(screen.getByLabelText(/^Phone/), "1234");
    await user.type(screen.getByLabelText("Number of people in the party"), "0");
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(screen.getByText(/Number of people must be a whole number/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("GuestList shows party, extra bed and arrival (own or via a party member)", () => {
    const base = {
      role: "guest" as const,
      invitations: [],
      phone: "+1",
      createdAt: "2026-11-01T00:00:00Z",
      lastLoginAt: null,
      pushSubscriptions: 0,
      accommodation: { hotelName: null, stayingOnProperty: true, roomNumber: null, roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
    };
    const guests: GuestRecord[] = [
      {
        ...base,
        id: "a",
        firstName: "Ravi",
        lastName: "Ram",
        partyName: "The Rams",
        partySize: 2,
        partyAdults: null,
        partyKids: null,
        accommodation: { ...base.accommodation, extraBed: true },
        arrival: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z", updatedAt: "2026-12-01T00:00:00Z" },
        arrivalSelfArranged: false,
      },
      { ...base, id: "b", firstName: "Sita", lastName: "Ram", partyName: "the rams", partySize: 2, partyAdults: null, partyKids: null, arrival: null, arrivalSelfArranged: false },
      { ...base, id: "c", firstName: "Solo", lastName: "Guest", partyName: null, partySize: null, partyAdults: null, partyKids: null, arrival: null, arrivalSelfArranged: false },
    ];
    render(<GuestList guests={guests} timeZone={TZ} />);
    const rows = screen.getAllByRole("listitem");
    expect(within(rows[0]).getByText("Party: The Rams · 2 people · Extra bed")).toBeInTheDocument();
    expect(within(rows[0]).getByTestId("guest-arrival")).toHaveTextContent("Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST");
    expect(within(rows[1]).getByTestId("guest-arrival")).toHaveTextContent("Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST (entered by Ravi Ram)");
    expect(within(rows[1]).getByTestId("guest-arrival")).toHaveAttribute("data-filled", "true");
    expect(within(rows[2]).getByTestId("guest-arrival")).toHaveTextContent("Arrival: not entered yet");
    expect(within(rows[2]).getByTestId("guest-arrival")).toHaveAttribute("data-filled", "false");
  });
});
