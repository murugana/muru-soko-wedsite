import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestForm, GuestList } from "@/components/admin/GuestAdmin";
import { NotifyForm } from "@/components/admin/NotifyForm";
import { buildInvitationOptions } from "@/lib/admin-forms";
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
  const options = buildInvitationOptions([
    { role: "guest", invitations: ["mehendi", "marriage"] },
    { role: "guest", invitations: ["mehendi"] },
    { role: "guest", invitations: ["marriage"] },
    { role: "guest", invitations: ["resort-events"] },
    { role: "guest", invitations: [] },
    { role: "admin", invitations: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] },
  ]);
  const send = () => screen.getByRole("button", { name: /^Send/ });

  it("offers every invitation + “No invitation set” with exact counts; Send stays disabled until one is ticked", async () => {
    render(<NotifyForm invitationOptions={options} />);
    const group = screen.getByRole("group", { name: "Send to" });
    expect(within(group).getAllByRole("checkbox").map((c) => (c as HTMLInputElement).labels?.[0]?.textContent)).toEqual([
      "Wedding + reception (2 guests)",
      "Reception only (0 guests)",
      "Resort events (mixer, games…) (1 guest)",
      "Social mixer (0 guests)",
      "Mehendi (2 guests)",
      "No invitation set (1 guest)",
    ]);
    expect(within(group).getAllByRole("checkbox").every((c) => !(c as HTMLInputElement).checked)).toBe(true);
    expect(group).toHaveAccessibleDescription(/Tick at least one invitation to send to/);
    expect(send()).toBeDisabled();
    expect(send()).toHaveTextContent("Send");
  });

  it("shows the recipient count before sending and sends to the ticked invitations", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ notification: { id: "n1", recipients: 3 } }), { status: 200 }));
    const user = userEvent.setup();
    render(<NotifyForm invitationOptions={options} />);
    const group = screen.getByRole("group", { name: "Send to" });
    await user.type(screen.getByLabelText("Title"), "Mehendi tonight");
    await user.type(screen.getByLabelText("Message"), "4 PM on the lawn");
    await user.type(screen.getByLabelText(/Link/), "/#event-mehendi");
    await user.click(within(group).getByRole("checkbox", { name: "Mehendi (2 guests)" }));
    // Exact match: the resort-events guest is not included.
    expect(screen.getByTestId("notify-invitation-reach")).toHaveTextContent("Reaches 2 guests.");
    expect(send()).toHaveTextContent("Send to 2 guests");
    await user.click(within(group).getByRole("checkbox", { name: "No invitation set (1 guest)" }));
    expect(screen.getByTestId("notify-invitation-reach")).toHaveTextContent("Reaches 3 guests.");
    await user.click(send());
    expect(await screen.findByRole("status")).toHaveTextContent("Sent to 3 devices (Mehendi or No invitation set).");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/notify");
    expect(JSON.parse(init.body)).toEqual({ title: "Mehendi tonight", body: "4 PM on the lawn", url: "/#event-mehendi", audience: ["mehendi", "none"] });
    expect(nav.refresh).toHaveBeenCalled();
    // Cleared after sending: nothing ticked, Send disabled again.
    expect(within(group).getAllByRole("checkbox").every((c) => !(c as HTMLInputElement).checked)).toBe(true);
    expect(send()).toBeDisabled();
  });

  it("validates the title and message; unticking everything disables Send again", async () => {
    const user = userEvent.setup();
    render(<NotifyForm invitationOptions={options} />);
    await user.click(screen.getByRole("checkbox", { name: "Wedding + reception (2 guests)" }));
    await user.click(send());
    expect(screen.getByRole("alert")).toHaveTextContent(/title and a message/);
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("checkbox", { name: "Wedding + reception (2 guests)" }));
    expect(send()).toBeDisabled();
    await user.type(screen.getByLabelText("Title"), "Hi");
    await user.type(screen.getByLabelText("Message"), "Hello");
    await user.click(send()); // disabled: nothing happens
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the API's message on a 400", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Choose who to send it to", issues: { audience: "Pick at least one invitation" } }), { status: 400 }),
    );
    const user = userEvent.setup();
    render(<NotifyForm invitationOptions={options} />);
    await user.type(screen.getByLabelText("Title"), "Hi");
    await user.type(screen.getByLabelText("Message"), "Hello");
    await user.click(screen.getByRole("checkbox", { name: "Mehendi (2 guests)" }));
    await user.click(send());
    expect(await screen.findByRole("alert")).toHaveTextContent("Choose who to send it to — Pick at least one invitation");
  });

  it("is keyboard usable (Tab to the invitations, Space ticks)", async () => {
    const user = userEvent.setup();
    render(<NotifyForm invitationOptions={options} />);
    screen.getByLabelText(/Link/).focus();
    await user.tab();
    expect(screen.getByRole("checkbox", { name: "Wedding + reception (2 guests)" })).toHaveFocus();
    await user.keyboard(" ");
    expect(screen.getByRole("checkbox", { name: "Wedding + reception (2 guests)" })).toBeChecked();
    expect(send()).toBeEnabled();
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
    const invitation = screen.getByRole("group", { name: "Invitation" });
    expect(invitation).toHaveAccessibleDescription(/No invitation set → reception only/);
    await user.click(within(invitation).getByRole("checkbox", { name: "Mehendi" }));
    await user.click(within(invitation).getByRole("checkbox", { name: "Wedding + reception" }));
    await user.type(screen.getByLabelText("Hotel"), "Nearby Hotel, ECR");
    // New guests start "not staying at the resort" (not everyone stays at a hotel).
    expect(screen.getByLabelText("Staying at the resort")).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Added Asha Raman.");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/guests/upsert");
    expect(JSON.parse(init.body)).toEqual({
      guests: [{ firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345", invitations: ["marriage", "mehendi"], hotelName: "Nearby Hotel, ECR" }],
    });
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("“Select all” ticks every invitation (there is no “Everything” box)", async () => {
    const user = userEvent.setup();
    render(<GuestForm />);
    await waitFor(() => expect(screen.getByTestId("admin-guest-form")).toHaveAttribute("data-hydrated", "true"));
    const invitation = screen.getByRole("group", { name: "Invitation" });
    expect(within(invitation).queryByRole("checkbox", { name: "Everything" })).toBeNull();
    await user.click(within(invitation).getByRole("checkbox", { name: "Mehendi" }));
    await user.click(within(invitation).getByRole("button", { name: "Select all" }));
    const boxes = within(invitation).getAllByRole("checkbox") as HTMLInputElement[];
    expect(boxes.map((c) => c.value)).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
    expect(boxes.every((c) => c.checked)).toBe(true);
    expect(within(invitation).getByRole("button", { name: "Select all" })).toBeDisabled();
    await user.click(within(invitation).getByRole("checkbox", { name: "Reception only" }));
    expect(within(invitation).getByRole("button", { name: "Select all" })).toBeEnabled();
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
      invitations: ["mehendi", "marriage", "family"],
      partyName: "The Raman family",
      partySize: 3,
      partyAdults: null,
      partyKids: null,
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
      invitations: [],
      partyName: null,
      partySize: null,
      partyAdults: null,
      partyKids: null,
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

  it("shows each guest's invitations as chips, flags old tags, and says when there is none", () => {
    render(<GuestList guests={guests} />);
    const [asha, ben] = screen.getAllByTestId("guest-invitations");
    expect(within(asha).getAllByTestId("invitation-chip").map((c) => c.textContent)).toEqual(["Wedding + reception", "Mehendi"]);
    expect(asha).toHaveTextContent("family (not an invitation)");
    expect(within(ben).getByTestId("invitation-chip")).toHaveTextContent("No invitation set → reception only");
  });

  it("filters by invitation (exact, “No invitation set”) and searches invitation names", async () => {
    const user = userEvent.setup();
    render(<GuestList guests={guests} />);
    const list = screen.getByRole("list", { name: "Guest list" });
    await user.selectOptions(screen.getByLabelText("Invitation"), "mehendi");
    expect(within(list).getByText(/Asha Raman/)).toBeInTheDocument();
    expect(within(list).queryByText(/Ben Lee/)).toBeNull();
    await user.selectOptions(screen.getByLabelText("Invitation"), "none");
    expect(within(list).queryByText(/Asha Raman/)).toBeNull();
    expect(within(list).getByText(/Ben Lee/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Invitation"), "social-mixer");
    expect(within(list).getByText("No guests match.")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Invitation"), "");
    await user.type(screen.getByPlaceholderText("Search guests"), "wedding + reception");
    expect(within(list).getByText(/Asha Raman/)).toBeInTheDocument();
    expect(within(list).queryByText(/Ben Lee/)).toBeNull();
  });

  it("the By party view shows invitations too", async () => {
    const user = userEvent.setup();
    render(<GuestList guests={guests} />);
    await user.click(screen.getByRole("button", { name: "By party" }));
    const card = screen.getAllByTestId("party-group").find((c) => c.getAttribute("data-party") === "The Raman family")!;
    expect(within(card).getByTestId("guest-invitations")).toHaveAttribute("data-invitations", "marriage,mehendi");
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
