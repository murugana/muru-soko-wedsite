import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GuestForm, GuestImport, GuestList } from "@/components/admin/GuestAdmin";
import { NotifyForm } from "@/components/admin/NotifyForm";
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

describe("GuestImport", () => {
  it("posts the CSV and shows created/updated/errors", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ created: 2, updated: 1, errors: ["Row 4: phone missing"] }), { status: 200 }),
    );
    const user = userEvent.setup();
    render(<GuestImport sampleHeader="firstName,lastName,phone" />);
    const csv = "firstName,lastName,phone\nAsha,Raman,+919840012345";
    await user.type(screen.getByLabelText("Paste CSV"), csv);
    await user.click(screen.getByRole("button", { name: "Import guests" }));
    expect(await screen.findByRole("status")).toHaveTextContent("2 created · 1 updated · 1 error");
    expect(screen.getByText("Row 4: phone missing")).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ csv });
  });
});

describe("GuestForm", () => {
  it("posts a GuestInput", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ guest: {} }), { status: 201 }));
    const user = userEvent.setup();
    render(<GuestForm />);
    await user.type(screen.getByLabelText("First name"), "Asha");
    await user.type(screen.getByLabelText("Last name"), "Raman");
    await user.type(screen.getByLabelText(/^Phone/), "+91 98400 12345");
    await user.type(screen.getByLabelText(/^Tags/), "family");
    await user.type(screen.getByLabelText("Hotel"), "Nearby Hotel");
    await user.click(screen.getByLabelText("Staying at the resort"));
    await user.click(screen.getByRole("button", { name: "Add guest" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Added Asha Raman.");
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body).toMatchObject({
      firstName: "Asha",
      lastName: "Raman",
      phone: "+91 98400 12345",
      role: "guest",
      tags: ["family"],
      accommodation: { hotelName: "Nearby Hotel", stayingOnProperty: false },
    });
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
