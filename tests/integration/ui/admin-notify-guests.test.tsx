import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestForm, GuestList } from "@/components/admin/GuestAdmin";
import { NotifyForm } from "@/components/admin/NotifyForm";
import { buildAudienceOptions } from "@/lib/admin-forms";
import type { GuestRecord } from "@/lib/types";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("NotifyForm", () => {
  it("posts title/body/url and shows the recipient count", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ notification: { id: "n1", recipients: 12 } }), { status: 200 }),
    );
    const user = userEvent.setup();
    render(<NotifyForm />);
    await user.type(screen.getByLabelText("Title"), "Shuttle update");
    await user.type(screen.getByLabelText("Message"), "Buses leave at 6:15 PM");
    await user.type(screen.getByLabelText(/Link/), "/transport");
    await user.click(screen.getByRole("button", { name: "Send to all guests" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to 12 devices.");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/notify");
    expect(JSON.parse(init.body)).toEqual({ title: "Shuttle update", body: "Buses leave at 6:15 PM", url: "/transport" });
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("omits url when empty and validates", async () => {
    const user = userEvent.setup();
    render(<NotifyForm />);
    await user.click(screen.getByRole("button", { name: "Send to all guests" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/title and a message/);
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ notification: { recipients: 1 } }), { status: 200 }));
    await user.type(screen.getByLabelText("Title"), "Hi");
    await user.type(screen.getByLabelText("Message"), "Hello");
    await user.click(screen.getByRole("button", { name: "Send to all guests" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: "Hi", body: "Hello" });
  });
});

describe("NotifyForm audience", () => {
  const manyTags = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot", "golf"];
  const options = buildAudienceOptions([
    { role: "guest", tags: ["mehendi", "family"] },
    { role: "guest", tags: ["mehendi"] },
    { role: "guest", tags: ["family"] },
    { role: "guest", tags: [] },
    { role: "admin", tags: [] },
  ]);

  it("offers Everyone plus every guest tag with counts, and sends to the ticked tags", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ notification: { id: "n1", recipients: 3 } }), { status: 200 }));
    const user = userEvent.setup();
    render(<NotifyForm audienceOptions={options} />);
    const group = screen.getByRole("group", { name: "Send to" });
    expect(within(group).getByRole("radio", { name: "Everyone (4 guests)" })).toBeChecked();
    expect(within(group).getAllByRole("checkbox").map((c) => (c as HTMLInputElement).labels?.[0]?.textContent)).toEqual([
      "family (2 guests)",
      "mehendi (2 guests)",
    ]);
    expect(within(group).queryByLabelText("Find a tag")).toBeNull();
    expect(group).toHaveAccessibleDescription(/Reaches 4 guests\..*Guests tab/);

    await user.type(screen.getByLabelText("Title"), "Mehendi tonight");
    await user.type(screen.getByLabelText("Message"), "4 PM on the lawn");
    await user.click(within(group).getByRole("checkbox", { name: "mehendi (2 guests)" }));
    expect(within(group).getByRole("radio", { name: "Only guests with these tags" })).toBeChecked();
    expect(screen.getByTestId("notify-audience-reach")).toHaveTextContent("Reaches 2 guests tagged mehendi.");
    await user.click(within(group).getByRole("checkbox", { name: "family (2 guests)" }));
    expect(screen.getByTestId("notify-audience-reach")).toHaveTextContent("Reaches 3 guests tagged mehendi or family.");
    await user.click(screen.getByRole("button", { name: "Send to selected guests" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to 3 devices (guests tagged mehendi or family).");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: "Mehendi tonight", body: "4 PM on the lawn", audience: ["mehendi", "family"] });
    // Back to Everyone after sending.
    expect(within(group).getByRole("radio", { name: "Everyone (4 guests)" })).toBeChecked();
    expect(screen.getByRole("button", { name: "Send to all guests" })).toBeInTheDocument();
  });

  it("needs a tag in 'Only guests with these tags' mode; Everyone clears the ticks", async () => {
    const user = userEvent.setup();
    render(<NotifyForm audienceOptions={options} />);
    await user.type(screen.getByLabelText("Title"), "Hi");
    await user.type(screen.getByLabelText("Message"), "Hello");
    await user.click(screen.getByRole("radio", { name: "Only guests with these tags" }));
    await user.click(screen.getByRole("button", { name: "Send to selected guests" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Please choose who to send it to.");
    expect(screen.getByText("Choose at least one tag, or Everyone")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.click(screen.getByRole("checkbox", { name: "family (2 guests)" }));
    await user.click(screen.getByRole("radio", { name: "Everyone (4 guests)" }));
    expect(screen.getByRole("checkbox", { name: "family (2 guests)" })).not.toBeChecked();
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ notification: { recipients: 5 } }), { status: 200 }));
    await user.click(screen.getByRole("button", { name: "Send to all guests" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: "Hi", body: "Hello" });
  });

  it("shows the API's message for a tag nobody has", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Invalid input", issues: { audience: "No guest has the tag “mehendi”." } }), { status: 400 }),
    );
    const user = userEvent.setup();
    render(<NotifyForm audienceOptions={options} />);
    await user.type(screen.getByLabelText("Title"), "Hi");
    await user.type(screen.getByLabelText("Message"), "Hello");
    await user.click(screen.getByRole("checkbox", { name: "mehendi (2 guests)" }));
    await user.click(screen.getByRole("button", { name: "Send to selected guests" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid input — No guest has the tag “mehendi”.");
  });

  it("filters a long tag list, keeping ticked tags visible", async () => {
    const user = userEvent.setup();
    render(<NotifyForm audienceOptions={buildAudienceOptions([...manyTags, "mehendi"].map((t) => ({ role: "guest" as const, tags: [t] })))} />);
    await user.click(screen.getByRole("checkbox", { name: "alpha (1 guest)" }));
    await user.type(screen.getByLabelText("Find a tag"), "meh");
    expect(screen.getAllByRole("checkbox").map((c) => c.getAttribute("value"))).toEqual(["alpha", "mehendi"]);
    await user.clear(screen.getByLabelText("Find a tag"));
    expect(screen.getAllByRole("checkbox")).toHaveLength(8);
    await user.click(screen.getByRole("checkbox", { name: "alpha (1 guest)" }));
    await user.type(screen.getByLabelText("Find a tag"), "zzz");
    expect(screen.getByText("No tag matches “zzz”.")).toBeInTheDocument();
  });

  it("is keyboard usable (Tab to the tags, Space ticks)", async () => {
    const user = userEvent.setup();
    render(<NotifyForm audienceOptions={options} />);
    screen.getByRole("radio", { name: "Everyone (4 guests)" }).focus();
    await user.tab(); // the radio group is one tab stop, so Tab lands on the first tag
    expect(screen.getByRole("checkbox", { name: "family (2 guests)" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByRole("checkbox", { name: "family (2 guests)" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "Only guests with these tags" })).toBeChecked();
  });
});

describe("GuestForm", () => {
  it("adds a guest through the upsert procedure (one guest, filled-in fields only)", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ dryRun: false, results: [{ index: 0, action: "create", guestId: "g9", login: { lastName: "Raman", phoneLast4: "2345" } }], summary: { created: 1, updated: 0, unchanged: 0, errors: 0 } }), { status: 200 }),
    );
    const user = userEvent.setup();
    render(<GuestForm />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    await user.type(screen.getByLabelText("First name"), "Asha");
    await user.type(screen.getByLabelText("Last name"), "Raman");
    await user.type(screen.getByLabelText(/^Phone/), "+91 98400 12345");
    await user.type(screen.getByLabelText(/^Tags/), "family");
    await user.type(screen.getByLabelText("Hotel"), "Nearby Hotel, ECR");
    await user.click(screen.getByLabelText("Staying at the resort"));
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Added Asha Raman.");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/guests/upsert");
    expect(JSON.parse(init.body)).toEqual({
      guests: [{ firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", tags: ["family"], hotelName: "Nearby Hotel, ECR" }],
    });
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("shows the procedure's field errors", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ dryRun: false, error: "Nothing was saved: 1 guest has errors", results: [{ index: 0, action: "error", login: null, errors: { phone: "Another guest has the same last name and phone ending" } }], summary: { created: 0, updated: 0, unchanged: 0, errors: 1 } }),
        { status: 400 },
      ),
    );
    const user = userEvent.setup();
    render(<GuestForm />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    await user.type(screen.getByLabelText("First name"), "Asha");
    await user.type(screen.getByLabelText("Last name"), "Raman");
    await user.type(screen.getByLabelText(/^Phone/), "12345");
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(await screen.findByText("Another guest has the same last name and phone ending")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Nothing was saved");
  });
});

describe("GuestList", () => {
  const guests: GuestRecord[] = [
    {
      id: "g1",
      firstName: "Asha",
      lastName: "Raman",
      role: "guest",
      tags: ["family"],
      partyName: "The Raman family",
      partySize: 3,
      accommodation: { hotelName: "Fortune Beach Resort, ECR Chennai", stayingOnProperty: true, roomNumber: "214", roommates: null, checkIn: null, checkOut: null, extraBed: true, notes: null },
      arrival: null,
      arrivalSelfArranged: false,
      phone: "+919840012345",
      createdAt: "2026-11-01T00:00:00Z",
      lastLoginAt: null,
      pushSubscriptions: 1,
    },
    {
      id: "g2",
      firstName: "Ben",
      lastName: "Lee",
      role: "admin",
      tags: [],
      partyName: null,
      partySize: null,
      accommodation: { hotelName: null, stayingOnProperty: false, roomNumber: null, roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
      arrival: null,
      arrivalSelfArranged: false,
      phone: "+12065550100",
      createdAt: "2026-11-01T00:00:00Z",
      lastLoginAt: "2026-11-20T00:00:00Z",
      pushSubscriptions: 0,
    },
  ];

  it("filters by search", async () => {
    const user = userEvent.setup();
    render(<GuestList guests={guests} />);
    expect(screen.getByText(/Asha Raman/)).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("Search guests"), "lee");
    expect(screen.queryByText(/Asha Raman/)).not.toBeInTheDocument();
    expect(screen.getByText(/Ben Lee/)).toBeInTheDocument();
  });

  it("deletes a guest after confirmation", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    const user = userEvent.setup();
    render(<GuestList guests={guests} />);
    await user.click(screen.getByRole("button", { name: "Remove Asha Raman" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/guests/g1", { method: "DELETE" }));
  });
});
