import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NotificationInbox } from "@/components/NotificationInbox";
import { NotificationBrowser, type PickerGuest } from "@/components/admin/NotificationBrowser";
import type { AdminNotification, AdminNotificationPage, BroadcastNotification, NotificationPage } from "@/lib/types";

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const TZ = "Asia/Kolkata";
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function note(i: number, extra: Partial<BroadcastNotification> = {}): BroadcastNotification {
  return {
    id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    title: `Note ${i}`,
    body: `Body ${i}`,
    url: null,
    kind: "broadcast",
    eventId: null,
    audience: ["mehendi"],
    sentAt: new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString(),
    recipients: 2,
    ...extra,
  };
}
const adminNote = (i: number, extra: Partial<AdminNotification> = {}): AdminNotification => ({ ...note(i), recipientGuestIds: [], recipientNames: [], ...extra });
const titles = (list: HTMLElement) => within(list).queryAllByRole("heading").map((h) => h.textContent);

describe("NotificationInbox (guest /notifications)", () => {
  it("Show older appends the next page in place until there is nothing older", async () => {
    const user = userEvent.setup();
    const first: NotificationPage = { notifications: [note(5), note(4)], nextCursor: "c1" };
    fetchMock
      .mockResolvedValueOnce(ok({ notifications: [note(3), note(2)], nextCursor: "c2" }))
      .mockResolvedValueOnce(ok({ notifications: [note(1)], nextCursor: null }));
    render(<NotificationInbox initial={first} timeZone={TZ} />);
    const list = screen.getByTestId("inbox-list");
    expect(titles(list)).toEqual(["Note 5", "Note 4"]);

    await user.click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => expect(titles(list)).toEqual(["Note 5", "Note 4", "Note 3", "Note 2"]));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/me/notifications?before=c1", expect.anything());

    await user.click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => expect(titles(list)).toEqual(["Note 5", "Note 4", "Note 3", "Note 2", "Note 1"]));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/me/notifications?before=c2", expect.anything());
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
    // Same look as before: kind chip, IST time, body.
    expect(within(list).getAllByTestId("inbox-item")[0]).toHaveTextContent(/From us.*IST.*Note 5.*Body 5/);
  });

  it("no button when everything fits on the first page; an error keeps the button", async () => {
    const { unmount } = render(<NotificationInbox initial={{ notifications: [note(1)], nextCursor: null }} timeZone={TZ} />);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
    unmount();
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    render(<NotificationInbox initial={{ notifications: [note(2)], nextCursor: "c" }} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Couldn’t load older/);
    expect(screen.getByRole("button", { name: "Show older" })).toBeEnabled();
  });

  it("a refreshed first page is merged in without dropping the older pages already shown", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValueOnce(ok({ notifications: [note(2)], nextCursor: "c2" }));
    const { rerender } = render(<NotificationInbox initial={{ notifications: [note(4), note(3)], nextCursor: "c1" }} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: "Show older" }));
    await waitFor(() => expect(titles(screen.getByTestId("inbox-list"))).toEqual(["Note 4", "Note 3", "Note 2"]));
    rerender(<NotificationInbox initial={{ notifications: [note(5), note(4)], nextCursor: "c0" }} timeZone={TZ} />);
    await waitFor(() => expect(titles(screen.getByTestId("inbox-list"))).toEqual(["Note 5", "Note 4", "Note 3", "Note 2"]));
    // The cursor still continues below what is loaded.
    fetchMock.mockResolvedValueOnce(ok({ notifications: [], nextCursor: null }));
    await user.click(screen.getByRole("button", { name: "Show older" }));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/me/notifications?before=c2", expect.anything());
  });
});

describe("NotificationBrowser (admin → Notify → Notifications)", () => {
  const guests: PickerGuest[] = [
    { id: "11111111-1111-4111-8111-111111111111", firstName: "Priya", lastName: "Sharma", partyName: "The Sharma family", role: "guest" },
    { id: "22222222-2222-4222-8222-222222222222", firstName: "Ram", lastName: "Sharma", partyName: "The Sharma family", role: "guest" },
    { id: "33333333-3333-4333-8333-333333333333", firstName: "Olga", lastName: "Other", partyName: null, role: "guest" },
  ];
  const all: AdminNotificationPage = {
    notifications: [
      adminNote(3, { kind: "arrival-reminder", audience: [], title: "When do you land?", recipientGuestIds: [guests[0].id, guests[2].id], recipientNames: ["Priya Sharma", "Olga Other"] }),
      adminNote(2, { audience: ["mehendi", "none"] }),
      adminNote(1, { audience: [] }),
    ],
    nextCursor: "all-1",
    guest: null,
  };
  const mine: NotificationPage = { notifications: [note(9, { kind: "arrival-update", title: "Arrival: Priya Sharma" })], nextCursor: null };
  const renderBrowser = () => render(<NotificationBrowser initialAll={all} initialMine={mine} guests={guests} timeZone={TZ} />);
  const list = () => screen.getByRole("list", { name: "Notifications" });
  const items = () => within(list()).queryAllByTestId("admin-notification");

  it("All notifications: kind, title, body, IST time, who it was addressed to, how many guests got it", () => {
    renderBrowser();
    expect(screen.getByRole("button", { name: "All notifications" })).toHaveAttribute("aria-pressed", "true");
    const [reminder, broadcast, old] = items();
    expect(reminder).toHaveTextContent("Arrival reminder");
    expect(reminder).toHaveTextContent("When do you land?");
    expect(reminder).toHaveTextContent(/IST · pushed to 2 guests/);
    expect(within(reminder).getByTestId("admin-notification-to")).toHaveTextContent("To: Priya Sharma, Olga Other");
    expect(within(broadcast).getByTestId("admin-notification-to")).toHaveTextContent("To: Mehendi, No invitation set");
    expect(within(old).getByTestId("admin-notification-to")).toHaveTextContent("To: Everyone (before invitations)");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("filter by guest (search → pick) and by kind; Clear goes back to everything; Show older keeps the filters", async () => {
    const user = userEvent.setup();
    renderBrowser();
    const byGuest: AdminNotificationPage = { notifications: [all.notifications[0]], nextCursor: "g-1", guest: { ...guests[0] } };
    fetchMock.mockResolvedValueOnce(ok(byGuest));
    await user.type(screen.getByRole("searchbox", { name: "Filter by guest" }), "sharma");
    const matches = screen.getByRole("list", { name: "Matching guests" });
    expect(within(matches).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Show notifications for Priya Sharma",
      "Show notifications for Ram Sharma",
    ]);
    await user.click(within(matches).getByRole("button", { name: "Show notifications for Priya Sharma" }));
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/admin/notifications?guestId=${guests[0].id}`, expect.anything());
    await waitFor(() => expect(items()).toHaveLength(1));
    expect(screen.getByTestId("admin-notification-guest")).toHaveTextContent("What Priya Sharma can see (The Sharma family)");

    fetchMock.mockResolvedValueOnce(ok({ notifications: [], nextCursor: null, guest: guests[0] }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "event-update");
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/admin/notifications?guestId=${guests[0].id}&kind=event-update`, expect.anything());
    expect(await within(list()).findByText("Priya Sharma hasn’t been sent anything of this kind yet.")).toBeInTheDocument();

    fetchMock.mockResolvedValueOnce(ok(byGuest));
    await user.selectOptions(screen.getByRole("combobox", { name: "Kind" }), "");
    await waitFor(() => expect(items()).toHaveLength(1));
    fetchMock.mockResolvedValueOnce(ok({ notifications: [adminNote(0)], nextCursor: null, guest: guests[0] }));
    await user.click(screen.getByRole("button", { name: "Show older" }));
    expect(fetchMock).toHaveBeenLastCalledWith(`/api/admin/notifications?guestId=${guests[0].id}&before=g-1`, expect.anything());
    await waitFor(() => expect(items()).toHaveLength(2));

    // Clearing the guest filter shows every notification again (the server-rendered first page, no request).
    const calls = fetchMock.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Clear guest filter" }));
    expect(items()).toHaveLength(3);
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("an unknown name says so", async () => {
    const user = userEvent.setup();
    renderBrowser();
    await user.type(screen.getByRole("searchbox", { name: "Filter by guest" }), "zed");
    expect(screen.getByText("No guest matches “zed”.")).toBeInTheDocument();
  });

  it("My notifications = the admin's own inbox; Show older there uses /api/me/notifications", async () => {
    const user = userEvent.setup();
    render(<NotificationBrowser initialAll={all} initialMine={{ ...mine, nextCursor: "me-1" }} guests={guests} timeZone={TZ} />);
    await user.click(screen.getByRole("button", { name: "My notifications" }));
    expect(screen.getByRole("button", { name: "My notifications" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("searchbox", { name: "Filter by guest" })).toBeNull();
    expect(items()).toHaveLength(1);
    expect(items()[0]).toHaveTextContent("Arrival update");
    expect(items()[0]).toHaveTextContent("Arrival: Priya Sharma");
    fetchMock.mockResolvedValueOnce(ok({ notifications: [note(8)], nextCursor: null }));
    await user.click(screen.getByRole("button", { name: "Show older" }));
    expect(fetchMock).toHaveBeenLastCalledWith("/api/me/notifications?before=me-1", expect.anything());
    await waitFor(() => expect(items()).toHaveLength(2));
    await user.click(screen.getByRole("button", { name: "All notifications" }));
    expect(items()).toHaveLength(3);
  });

  it("a new server render (after sending) shows the new notification at the top", async () => {
    const { rerender } = renderBrowser();
    rerender(<NotificationBrowser initialAll={{ ...all, notifications: [adminNote(4, { title: "Just sent" }), ...all.notifications] }} initialMine={mine} guests={guests} timeZone={TZ} />);
    await waitFor(() => expect(items()[0]).toHaveTextContent("Just sent"));
    expect(items()).toHaveLength(4);
  });
});
