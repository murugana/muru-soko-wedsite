/**
 * UI: "We'll get there ourselves" (home banner + /travel state), and the admin Guests tab additions — arrival count +
 * filters, "Remind missing guests" confirmation, "By party" view, device summary, party picker hint, bulk "new party".
 */
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArrivalBanner, SELF_DONE_MS } from "@/components/ArrivalBanner";
import { ArrivalForm } from "@/components/ArrivalForm";
import { GuestForm, GuestList } from "@/components/admin/GuestAdmin";
import { GuestTable } from "@/components/admin/GuestTable";
import type { ArrivalMember, ArrivalReminderResponse, ArrivalResponse, GuestRecord, GuestUpsertResponse } from "@/lib/types";
import ui from "../../../content/ui.json";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const TZ = "Asia/Kolkata";
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const BANNER = {
  bannerImportant: "Important",
  bannerTitle: "When do you land?",
  bannerBody: "Add your flight.",
  bannerCta: "Add flight details",
  bannerSelfCta: "We'll get there ourselves",
  bannerSelfDone: "Noted: you'll make your own way. Change it on the {page}.",
  bannerSelfDoneLink: "Getting There page",
  bannerSelfWho: "Who's making their own way?",
  bannerSelfJustMe: "Just me",
  bannerSelfEveryone: "Everyone in my party who hasn't answered ({n})",
  bannerSelfDoneParty: "Noted: your party will make its own way. Change it on the {page}.",
};
const FORM_COPY = {
  ...ui.arrival,
  intro: "Tell us your flight.",
  partyDoneSelf: "{name} told us you'll make your own way.",
  saved: "Saved!",
  selfArranged: "You told us you'll make your own way.",
  selfArrangedUndone: "Got it. Please add your flight.",
};
const ME: ArrivalMember = { guestId: "me", firstName: "Me", lastName: "Ram", you: true, kid: false, arrival: null, selfArranged: false, by: null };

describe("ArrivalBanner: We'll get there ourselves", () => {
  it("on their own (no one else in the party without an answer): saves selfArranged at once, confirms briefly, then disappears", async () => {
    fetchMock.mockResolvedValueOnce(json({ arrival: null, selfArranged: true, party: { partyName: null, filled: true, filledBy: null }, members: [] }));
    const user = userEvent.setup();
    render(<ArrivalBanner copy={BANNER} />);
    const banner = screen.getByRole("region", { name: "Important When do you land?" });
    await waitFor(() => expect(banner).toHaveAttribute("data-hydrated", "true"));
    expect(within(banner).getByRole("link", { name: "Add flight details" })).toHaveAttribute("href", "/travel#arrival");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await user.click(within(banner).getByRole("button", { name: "We'll get there ourselves" }));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/me/arrival");
    expect(init.method).toBe("PUT");
    // Nobody else to ask about: just the guest, no "who for?" step.
    expect(JSON.parse(init.body)).toEqual({ selfArranged: true });
    expect(await screen.findByTestId("arrival-banner-done")).toHaveTextContent("Noted: you'll make your own way. Change it on the Getting There page.");
    expect(screen.getByRole("link", { name: "Getting There page" })).toHaveAttribute("href", "/travel#arrival");
    expect(screen.getByRole("status")).toBe(screen.getByTestId("arrival-banner-done"));
    expect(screen.queryByTestId("arrival-banner")).toBeNull();
    act(() => vi.advanceTimersByTime(SELF_DONE_MS + 10));
    expect(screen.queryByTestId("arrival-banner-done")).toBeNull();
  });

  it.each([
    ["Just me", { selfArranged: true }, "Noted: you'll make your own way."],
    ["Everyone in my party who hasn't answered (3)", { selfArranged: true, applyTo: "unanswered" }, "Noted: your party will make its own way."],
  ])("in a party with others unanswered: asks who for first — %s", async (choice, body, done) => {
    fetchMock.mockResolvedValueOnce(json({ arrival: null, selfArranged: true, party: { partyName: "The Rams", filled: true, filledBy: null }, members: [] }));
    const user = userEvent.setup();
    render(<ArrivalBanner copy={BANNER} othersUnanswered={2} />);
    await waitFor(() => expect(screen.getByTestId("arrival-banner")).toHaveAttribute("data-hydrated", "true"));
    const self = screen.getByRole("button", { name: "We'll get there ourselves" });
    expect(self).toHaveAttribute("aria-expanded", "false");
    await user.click(self);
    // Nothing saved yet: the guest chooses who it is for.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(self).toHaveAttribute("aria-expanded", "true");
    const who = screen.getByRole("group", { name: "Who's making their own way?" });
    await user.click(within(who).getByRole("button", { name: choice }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(body);
    expect(await screen.findByTestId("arrival-banner-done")).toHaveTextContent(done);
  });

  it("keeps the banner and shows an error when saving fails", async () => {
    fetchMock.mockResolvedValueOnce(json({ error: "Please log in" }, 401));
    const user = userEvent.setup();
    render(<ArrivalBanner copy={BANNER} />);
    await waitFor(() => expect(screen.getByTestId("arrival-banner")).toHaveAttribute("data-hydrated", "true"));
    await user.click(screen.getByRole("button", { name: "We'll get there ourselves" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't save");
    expect(screen.getByTestId("arrival-banner")).toBeInTheDocument();
  });
});

describe("ArrivalForm: making our own way", () => {
  const OWN: ArrivalResponse = {
    arrival: null,
    selfArranged: true,
    party: { partyName: "The Rams", filled: true, filledBy: { guestId: "me", firstName: "Me", lastName: "Ram", arrival: null, selfArranged: true } },
    members: [{ ...ME, selfArranged: true }],
  };

  it("shows the state and can undo it", async () => {
    fetchMock
      .mockResolvedValueOnce(json(OWN))
      .mockResolvedValueOnce(json({ arrival: null, selfArranged: false, party: { partyName: "The Rams", filled: false, filledBy: null }, members: [ME] }));
    const user = userEvent.setup();
    render(<ArrivalForm copy={FORM_COPY} timeZone={TZ} />);
    expect(await screen.findByTestId("arrival-self-arranged")).toHaveTextContent("You told us you'll make your own way.");
    expect(screen.queryByTestId("arrival-party-done")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ selfArranged: false });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Got it. Please add your flight."));
    expect(screen.queryByTestId("arrival-self-arranged")).toBeNull();
    // Nothing entered any more → the empty form, focused on the flight number.
    expect(screen.getByLabelText(/^Flight number/)).toHaveFocus();
  });

  it("saving a flight replaces the 'own way' note", async () => {
    fetchMock.mockResolvedValueOnce(json(OWN)).mockResolvedValueOnce(
      json({
        arrival: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z", updatedAt: "2026-12-01T00:00:00Z" },
        selfArranged: false,
        party: {
          partyName: "The Rams",
          filled: true,
          filledBy: { guestId: "me", firstName: "Me", lastName: "Ram", arrival: { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z", updatedAt: "2026-12-01T00:00:00Z" }, selfArranged: false },
        },
        members: [ME],
      }),
    );
    const user = userEvent.setup();
    render(<ArrivalForm copy={FORM_COPY} timeZone={TZ} />);
    await screen.findByTestId("arrival-self-arranged");
    expect(screen.queryByRole("form", { name: "Arrival details" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit" }));
    expect(screen.getByLabelText(/^Flight number/)).toHaveValue("");
    await user.type(screen.getByLabelText(/^Flight number/), "EK 544");
    await user.type(screen.getByLabelText(/^Arrival date/), "2026-12-08");
    await user.type(screen.getByLabelText(/^Landing time/), "03:35");
    await user.click(screen.getByRole("button", { name: "Save arrival details" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved!"));
    expect(screen.queryByTestId("arrival-self-arranged")).toBeNull();
    expect(screen.getByTestId("arrival-summary")).toHaveAttribute("data-kind", "flight");
  });

  it("says when another party member said the guest makes their own way", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        arrival: null,
        selfArranged: true,
        party: { partyName: "The Rams", filled: true, filledBy: { guestId: "g2", firstName: "Sita", lastName: "Ram", arrival: null, selfArranged: true } },
        members: [
          { ...ME, selfArranged: true, by: "Sita Ram" },
          { guestId: "g2", firstName: "Sita", lastName: "Ram", you: false, kid: false, arrival: null, selfArranged: true, by: null },
        ],
      } satisfies ArrivalResponse),
    );
    render(<ArrivalForm copy={FORM_COPY} timeZone={TZ} />);
    expect(await screen.findByTestId("arrival-party-done")).toHaveTextContent("Sita Ram told us you'll make your own way.");
    expect(screen.getByRole("button", { name: ui.arrival.summaryAddOwn })).toBeInTheDocument();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Admin Guests tab

function g(id: string, first: string, last: string, over: Partial<GuestRecord> = {}): GuestRecord {
  return {
    id,
    firstName: first,
    lastName: last,
    role: "guest",
    invitations: [],
    partyName: null,
    partySize: null,
    partyAdults: null,
    partyKids: null,
    accommodation: { hotelName: null, stayingOnProperty: true, room: null, checkIn: null, checkOut: null, notes: null },
    arrival: null,
    arrivalSelfArranged: false,
    phone: "+1",
    createdAt: "2026-11-01T00:00:00Z",
    lastLoginAt: null,
    pushSubscriptions: 0,
    ...over,
  };
}
const flight = { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z", updatedAt: "2026-12-01T00:00:00Z" };
const GUESTS = [
  // Answers are per person: Ravi entered his flight for Sita too; Lata said the Iyers make their own way.
  g("a", "Ravi", "Ram", { partyName: "The Rams", partySize: 3, partyAdults: 3, partyKids: 0, arrival: flight, arrivalBy: "a", pushSubscriptions: 1 }),
  g("b", "Sita", "Ram", { partyName: "The Rams", partySize: 3, partyAdults: 3, partyKids: 0, arrival: flight, arrivalBy: "a" }),
  g("c", "Lata", "Iyer", { partyName: "The Iyers", arrivalSelfArranged: true, arrivalBy: "c" }),
  g("d", "Mani", "Iyer", { partyName: "The Iyers", arrivalSelfArranged: true, arrivalBy: "c", pushSubscriptions: 2 }),
  g("e", "Zed", "Zee", { partyName: "The Zees" }),
  g("f", "Solo", "Traveller", { pushSubscriptions: 1 }),
];
const DEFAULTS = { title: "When do you land?", body: "Please add your flight." };
const names = () =>
  within(screen.getByRole("list", { name: "Guest list" }))
    .queryAllByTestId("guest-arrival")
    .map((el) => el.closest("li")!.querySelector("p")!.textContent!.trim());

describe("GuestList: arrival count, filters, devices, By party", () => {
  it("shows the counts and filters to missing arrival and/or no devices", async () => {
    const user = userEvent.setup();
    render(<GuestList guests={GUESTS} timeZone={TZ} reminderDefaults={DEFAULTS} />);
    expect(screen.getByTestId("arrival-missing-count")).toHaveTextContent("2 guests in 2 parties have no arrival details yet.");
    expect(screen.getByTestId("device-summary")).toHaveTextContent("3 of 6 guests have notifications on.");
    expect(within(screen.getByRole("list", { name: "Guest list" })).getAllByTestId("guest-arrival").map((el) => el.dataset.arrival)).toEqual([
      "flight",
      "flight",
      "self",
      "self",
      "missing",
      "missing",
    ]);
    expect(screen.getAllByTestId("guest-arrival")[3]).toHaveTextContent("Arrival: making their own way (set by Lata Iyer)");

    await user.click(screen.getByLabelText("Show only missing arrival"));
    expect(names()).toEqual(["Zed Zee", "Solo Traveller"]);
    await user.click(screen.getByLabelText("Show only guests with no devices"));
    expect(names()).toEqual(["Zed Zee"]);
    await user.click(screen.getByLabelText("Show only missing arrival"));
    expect(names()).toEqual(["Sita Ram", "Lata Iyer", "Zed Zee"]);
    await user.type(screen.getByPlaceholderText("Search guests"), "own way");
    expect(names()).toEqual(["Lata Iyer"]);
  });

  it("By party: one card per party with members, size vs. members, arrival and notification coverage", async () => {
    const user = userEvent.setup();
    render(<GuestList guests={GUESTS} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: "By party" }));
    expect(screen.getByRole("button", { name: "By party" })).toHaveAttribute("aria-pressed", "true");
    const cards = screen.getAllByTestId("party-group");
    expect(cards.map((c) => c.dataset.party)).toEqual(["", "The Iyers", "The Rams", "The Zees"]);
    const rams = cards[2];
    expect(rams).toHaveAttribute("data-arrival", "flight");
    expect(within(rams).getByTestId("party-size")).toHaveTextContent("2 on the list · party size 3");
    expect(within(rams).getByTestId("party-size")).toHaveAttribute("data-mismatch", "true");
    expect(within(rams).getByTestId("party-arrival")).toHaveTextContent("Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST");
    expect(within(rams).getByTestId("party-devices")).toHaveTextContent("Notifications on: 1 of 2");
    expect(within(cards[1]).getByTestId("party-arrival")).toHaveTextContent("Arrival: making their own way");
    expect(cards[0]).toHaveTextContent("Solo Traveller(no party name)");

    await user.click(screen.getByLabelText("Show only missing arrival"));
    expect(screen.getAllByTestId("party-group").map((c) => c.dataset.party)).toEqual(["", "The Zees"]);
  });

  it("Remind missing guests: confirms who it reaches (dry run), then sends the edited message", async () => {
    const parties = [
      { partyName: null, guests: [{ id: "f", firstName: "Solo", lastName: "Traveller" }] },
      { partyName: "The Zees", guests: [{ id: "e", firstName: "Zed", lastName: "Zee" }] },
    ];
    const dry: ArrivalReminderResponse = { dryRun: true, ...DEFAULTS, url: "/travel#arrival", parties, counts: { guests: 2, parties: 2 } };
    fetchMock.mockResolvedValueOnce(json(dry)).mockResolvedValueOnce(json({ ...dry, dryRun: false, title: "Flights!" }));
    const user = userEvent.setup();
    render(<GuestList guests={GUESTS} timeZone={TZ} reminderDefaults={DEFAULTS} />);
    await waitFor(() => expect(screen.getByTestId("arrival-reminder")).toHaveAttribute("data-hydrated", "true"));
    await user.click(screen.getByRole("button", { name: "Remind missing guests" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ ...DEFAULTS, dryRun: true });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/admin/notify/arrival-reminder");
    const confirm = await screen.findByTestId("arrival-reminder-confirm");
    expect(within(confirm).getByTestId("arrival-reminder-reach")).toHaveTextContent("2 guests in 2 parties");
    expect(within(confirm).getByTestId("arrival-reminder-recipients")).toHaveTextContent("Solo Traveller");
    expect(within(confirm).getByTestId("arrival-reminder-recipients")).toHaveTextContent("The Zees: Zed Zee");
    expect(within(confirm).getByLabelText("Reminder title")).toHaveValue(DEFAULTS.title);
    await user.clear(within(confirm).getByLabelText("Reminder title"));
    await user.type(within(confirm).getByLabelText("Reminder title"), "Flights!");
    await user.click(within(confirm).getByRole("button", { name: "Send to 2 guests" }));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ title: "Flights!", body: DEFAULTS.body });
    expect(await screen.findByText("Reminder sent to 2 guests in 2 parties.")).toBeInTheDocument();
    expect(screen.queryByTestId("arrival-reminder-confirm")).toBeNull();
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("the reminder button is disabled when every party is done; Cancel sends nothing", async () => {
    const done = GUESTS.map((x) => ({ ...x, arrivalSelfArranged: !x.arrival }));
    const { unmount } = render(<GuestList guests={done} timeZone={TZ} reminderDefaults={DEFAULTS} />);
    expect(screen.getByTestId("arrival-missing-count")).toHaveTextContent("Everyone has arrival details.");
    expect(screen.getByRole("button", { name: "Remind missing guests" })).toBeDisabled();
    unmount();

    fetchMock.mockResolvedValueOnce(json({ dryRun: true, ...DEFAULTS, url: "/travel#arrival", parties: [], counts: { guests: 0, parties: 0 } }));
    const user = userEvent.setup();
    render(<GuestList guests={GUESTS} timeZone={TZ} reminderDefaults={DEFAULTS} />);
    await waitFor(() => expect(screen.getByTestId("arrival-reminder")).toHaveAttribute("data-hydrated", "true"));
    await user.click(screen.getByRole("button", { name: "Remind missing guests" }));
    // Someone answered in the meantime: the server's count wins.
    expect(await screen.findByTestId("arrival-reminder-reach")).toHaveTextContent("Nobody is missing arrival details now");
    expect(screen.getByRole("button", { name: "Send to 0 guests" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("arrival-reminder-confirm")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("GuestForm: party picker", () => {
  it("suggests existing parties and flags new party names", async () => {
    fetchMock.mockResolvedValue(
      json({ dryRun: false, results: [{ index: 0, action: "create", guestId: "n", login: null }], summary: { created: 1, updated: 0, unchanged: 0, errors: 0 } }),
    );
    const user = userEvent.setup();
    const { container } = render(<GuestForm guests={GUESTS} />);
    const options = [...container.querySelectorAll("#guest-party-names option")].map((o) => [o.getAttribute("value"), o.getAttribute("label")]);
    expect(options).toEqual([
      ["The Iyers", "The Iyers (2)"],
      ["The Rams", "The Rams (2)"],
      ["The Zees", "The Zees (1)"],
    ]);
    const field = screen.getByRole("combobox", { name: /^Party name/ });
    await user.type(field, "the  rams");
    expect(screen.getByTestId("party-hint")).toHaveTextContent("Will join The Rams (2 guests)");
    await user.clear(field);
    await user.type(field, "The Rans");
    expect(screen.getByTestId("party-hint")).toHaveAttribute("data-kind", "new");
    expect(screen.getByTestId("party-hint")).toHaveTextContent("New party");
    await user.clear(field);
    await user.type(field, "The Iyers");
    expect(screen.getByTestId("party-hint")).toHaveTextContent("Joins The Iyers (2 guests)");
  });

  it("editing the only member of a party doesn't call its own party new", () => {
    render(<GuestForm guests={GUESTS} guest={GUESTS[4]} />);
    expect(screen.queryByTestId("party-hint")).toBeNull();
  });
});

describe("guest table preview: new party badge", () => {
  it("marks rows whose party name starts a new party", async () => {
    const response: GuestUpsertResponse = {
      dryRun: true,
      results: [
        { index: 0, action: "create", login: null, party: { name: "The Rams", status: "existing", members: 2 }, changes: { partyName: { from: null, to: "The Rams" } } },
        { index: 1, action: "create", login: null, party: { name: "The Rans", status: "new", members: 0 }, changes: { partyName: { from: null, to: "The Rans" } } },
      ],
      summary: { created: 2, updated: 0, unchanged: 0, errors: 0 },
    };
    fetchMock.mockResolvedValueOnce(json(response));
    const user = userEvent.setup();
    render(<GuestTable />);
    fireEvent.change(screen.getByLabelText("Row 1 · Last name"), { target: { value: "A" } });
    fireEvent.change(screen.getByLabelText("Row 1 · Party"), { target: { value: "the rams" } });
    fireEvent.change(screen.getByLabelText("Row 2 · Last name"), { target: { value: "B" } });
    fireEvent.change(screen.getByLabelText("Row 2 · Party"), { target: { value: "The Rans" } });
    await user.click(screen.getByRole("button", { name: "Preview changes" }));
    await screen.findByTestId("guest-preview-summary");
    const rows = screen.getAllByTestId("guest-table-row");
    expect(within(rows[0]).getByText("saved as The Rams")).toBeInTheDocument();
    expect(within(rows[0]).queryByTestId("party-new")).toBeNull();
    expect(within(rows[1]).getByTestId("party-new")).toHaveTextContent("new party");
  });
});
