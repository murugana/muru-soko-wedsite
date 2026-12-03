import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventForm } from "@/components/admin/EventForm";
import { EventManager } from "@/components/admin/EventManager";
import { buildInvitationOptions } from "@/lib/admin-forms";
import type { WeddingEvent } from "@/lib/types";
import { nav, resetNav } from "./nav-mock";

vi.mock("next/navigation", async () => (await import("./nav-mock")).navigationMock());

const IST = "Asia/Kolkata";

const existing: WeddingEvent = {
  id: "ev-42",
  slug: "muhurtham",
  title: "Muhurtham",
  description: "The ceremony",
  category: "wedding",
  venueName: "Seaside Mandapam",
  venueAddress: null,
  mapUrl: null,
  onProperty: true,
  startsAt: "2026-12-10T02:00:00.000Z",
  endsAt: "2026-12-10T05:00:00.000Z",
  dressCode: "Indian traditional",
  audience: ["marriage"],
  reminderMinutesBefore: 90,
  reminderSentAt: null,
  published: true,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  resetNav();
  fetchMock = vi.fn(async (_url: string, init?: RequestInit) =>
    new Response(JSON.stringify({ event: { ...existing, ...(init?.body ? JSON.parse(String(init.body)) : {}) } }), {
      status: init?.method === "POST" ? 201 : 200,
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

// The invitation list + guest counts (the admin page builds these from getInvitations() + listGuests()).
const options = buildInvitationOptions([
  { role: "guest", invitations: ["marriage"] },
  { role: "guest", invitations: ["marriage", "mehendi"] },
  { role: "guest", invitations: ["marriage", "reception", "resort-events", "social-mixer", "mehendi"] },
  { role: "guest", invitations: [] },
]);

const setDateTime = (label: RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe("admin EventForm", () => {
  it("creates an event with every field, converting IST to UTC", async () => {
    const user = userEvent.setup();
    render(<EventForm timeZone={IST} invitationOptions={options} />);
    const form = screen.getByTestId("admin-event-form");
    await user.type(within(form).getByLabelText("Title"), "Sangeet");
    await user.type(within(form).getByLabelText("Description"), "Music and dancing");
    await user.selectOptions(within(form).getByLabelText("Category"), "wedding");
    await user.type(within(form).getByLabelText("Dress code"), "Bright colours");
    setDateTime(/^Starts/, "2026-12-09T16:00");
    setDateTime(/^Ends/, "2026-12-09T22:00");
    await user.type(within(form).getByLabelText("Venue"), "Banquet Hall");
    await user.type(within(form).getByLabelText("Venue address"), "ECR");
    await user.type(within(form).getByLabelText("Map link"), "https://maps.example/x");
    const audience = within(form).getByRole("group", { name: "Invitations" });
    expect(within(audience).getAllByRole("checkbox").filter((c) => (c as HTMLInputElement).checked)).toHaveLength(0);
    await user.click(within(audience).getByRole("checkbox", { name: "Mehendi" }));
    // The Mehendi invitee + the guest holding every invitation.
    expect(within(audience).getByTestId("event-invitation-reach")).toHaveTextContent("Seen by 2 guests.");
    await user.click(within(audience).getByRole("checkbox", { name: "Reception only" }));
    // + the guest with no invitation (reception only); still not the "marriage"-only guest.
    expect(within(audience).getByTestId("event-invitation-reach")).toHaveTextContent("Seen by 3 guests.");
    await user.selectOptions(within(form).getByLabelText("Reminder"), "120");
    await user.click(within(form).getByLabelText("At the resort")); // untick
    await user.click(within(form).getByLabelText("Published")); // untick → draft
    await user.click(within(form).getByLabelText("Notify guests about this change"));
    await user.click(within(form).getByRole("button", { name: "Create event" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/events");
    expect(init.method).toBe("POST");
    expect(init.headers).toMatchObject({ "Content-Type": "application/json" });
    expect(JSON.parse(init.body)).toEqual({
      title: "Sangeet",
      description: "Music and dancing",
      category: "wedding",
      venueName: "Banquet Hall",
      venueAddress: "ECR",
      mapUrl: "https://maps.example/x",
      onProperty: false,
      startsAt: "2026-12-09T10:30:00.000Z",
      endsAt: "2026-12-09T16:30:00.000Z",
      dressCode: "Bright colours",
      audience: ["reception", "mehendi"],
      reminderMinutesBefore: 120,
      published: false,
      notify: true,
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Event created.");
    expect(nav.refresh).toHaveBeenCalled();
  }, 20_000); // types into every field: slow on a busy machine

  it("does not submit when required fields are missing", async () => {
    const user = userEvent.setup();
    render(<EventForm timeZone={IST} />);
    await user.click(screen.getByRole("button", { name: "Create event" }));
    expect(screen.getByText("Title is required")).toBeInTheDocument();
    expect(screen.getByText("Start date & time is required")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("edits an existing event with PATCH, prefilled in IST, without notify by default", async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<EventForm event={existing} timeZone={IST} onDone={onDone} />);
    expect(screen.getByLabelText(/^Starts/)).toHaveValue("2026-12-10T07:30");
    expect(screen.getByLabelText("Reminder")).toHaveValue("90");
    setDateTime(/^Starts/, "2026-12-10T08:00");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/admin/events/ev-42");
    expect(init.method).toBe("PATCH");
    const body = JSON.parse(init.body);
    expect(body.startsAt).toBe("2026-12-10T02:30:00.000Z");
    expect(body.endsAt).toBe("2026-12-10T05:00:00.000Z");
    expect(body).not.toHaveProperty("notify");
  });

  it("an existing event's invitations are ticked; old tags are dropped; saving needs at least one", async () => {
    const user = userEvent.setup();
    render(<EventForm event={{ ...existing, audience: ["mehendi", "old-tag"] }} timeZone={IST} invitationOptions={options} />);
    const group = screen.getByRole("group", { name: "Invitations" });
    expect(within(group).getByRole("checkbox", { name: "Mehendi" })).toBeChecked();
    expect(within(group).queryByRole("checkbox", { name: /old-tag/ })).toBeNull();
    expect(within(group).getByRole("checkbox", { name: "Wedding + reception" })).not.toBeChecked();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).audience).toEqual(["mehendi"]);

    await user.click(within(group).getByRole("checkbox", { name: "Mehendi" }));
    expect(within(group).getByTestId("event-invitation-reach")).toHaveTextContent("Tick at least one invitation.");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(screen.getByText("Choose at least one invitation")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("offers every invitation (the retired “Everything” is gone)", () => {
    render(<EventForm timeZone={IST} invitationOptions={options} />);
    const group = screen.getByRole("group", { name: "Invitations" });
    expect(within(group).getAllByRole("checkbox").map((c) => c.getAttribute("value"))).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
    expect(within(group).queryByRole("checkbox", { name: "Everything" })).toBeNull();
    expect(within(group).queryByRole("button", { name: "Select all" })).toBeNull();
  });

  it("a new event can't be created without an invitation", async () => {
    const user = userEvent.setup();
    render(<EventForm timeZone={IST} invitationOptions={options} />);
    const form = screen.getByTestId("admin-event-form");
    await user.type(within(form).getByLabelText("Title"), "Sangeet");
    await user.type(within(form).getByLabelText("Venue"), "Hall");
    setDateTime(/^Starts/, "2026-12-09T16:00");
    await user.click(within(form).getByRole("button", { name: "Create event" }));
    expect(screen.getByText("Choose at least one invitation")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows API validation errors", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: "Invalid event", issues: { startsAt: "Must be in December" } }), { status: 400 }),
    );
    const user = userEvent.setup();
    render(<EventForm event={existing} timeZone={IST} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid event — Must be in December");
  });
});

describe("admin EventManager", () => {
  it("deletes after confirmation", async () => {
    vi.stubGlobal("confirm", vi.fn(() => true));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const user = userEvent.setup();
    render(<EventManager events={[existing]} timeZone={IST} />);
    await user.click(screen.getByRole("button", { name: "Delete Muhurtham" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/admin/events/ev-42", { method: "DELETE" }));
    expect(nav.refresh).toHaveBeenCalled();
  });

  it("does nothing when deletion is cancelled", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false));
    const user = userEvent.setup();
    render(<EventManager events={[existing]} timeZone={IST} />);
    await user.click(screen.getByRole("button", { name: "Delete Muhurtham" }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads an event into the form for editing", async () => {
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    const user = userEvent.setup();
    render(<EventManager events={[existing]} timeZone={IST} />);
    expect(screen.getByRole("button", { name: "Create event" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Muhurtham" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Muhurtham");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeInTheDocument();
    // Scrolls up to the form without forcing `behavior: "smooth"`, so the CSS scroll-behavior decides
    // (smooth, but instant for prefers-reduced-motion).
    expect(scrollTo).toHaveBeenCalledWith({ top: 0 });
  });
});
