import { expect, loginViaApi, showOlderUntil, test, uid } from "./support/fixtures";

/**
 * Notification history: a guest pages back through everything they were sent ("Show older"); admins browse every
 * stored notification in Admin → Notify → Notifications, filter by a guest (exactly that guest's inbox) and by kind, and
 * see their own inbox ("My notifications").
 *
 * Isolation: the paging guest holds only the "reception" invitation (set explicitly — test guests normally have none),
 * and the broadcasts go to `reception` only, so other tests' guests (no invitation / the shared Guest) never get them;
 * the guest says they make their own way, so arrival reminders from parallel tests don't reach them either.
 */
test.describe("notification history", () => {
  test("a guest with more than a page of notifications pages back through all of them", async ({ page, admin, makeGuest }) => {
    test.setTimeout(120_000);
    const g = await makeGuest({ firstName: "Paging", invitations: ["reception"], arrivalSelfArranged: true });
    const prefix = `Old note ${uid()}`;
    const COUNT = 33;
    // One after another, so they are stored in this order (newest = the last one sent).
    for (let i = 1; i <= COUNT; i++) {
      const res = await admin.post("/api/admin/notify", { data: { title: `${prefix} ${i}`, body: `Note number ${i}.`, audience: ["reception"] } });
      expect(res.status(), await res.text()).toBe(200);
    }

    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/notifications");
    const inbox = page.getByRole("region", { name: "Inbox" });
    const list = page.getByTestId("inbox-list");
    // The first page: 30 entries, the newest first, and a "Show older" button.
    await expect(list).toHaveAttribute("data-count", "30");
    await expect(inbox.getByRole("heading").first()).toHaveText(`${prefix} ${COUNT}`);
    const older = page.getByRole("button", { name: "Show older" });
    await expect(older).toBeVisible();
    await expect(inbox.getByRole("heading", { name: `${prefix} 1`, exact: true })).toHaveCount(0);

    await showOlderUntil(page, inbox.getByRole("heading", { name: `${prefix} 1`, exact: true }));
    const mine = (await inbox.getByRole("heading").allTextContents()).filter((t) => t.startsWith(`${prefix} `));
    expect(mine).toEqual(Array.from({ length: COUNT }, (_, i) => `${prefix} ${COUNT - i}`)); // all, once each, newest first
    // Same look for older entries: kind chip, IST time, body.
    const oldest = inbox.getByTestId("inbox-item").filter({ hasText: `${prefix} 1` }).filter({ hasText: "Note number 1." });
    await expect(oldest).toContainText("From us");
    await expect(oldest.locator("time")).toContainText("IST");
    // No horizontal overflow at phone width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });

  test("admin filters by a guest (incl. an arrival reminder addressed to them) and by kind; 'My notifications' shows arrival updates", async ({
    page,
    browser,
    baseURL,
    admin,
    makeGuest,
  }) => {
    test.setTimeout(120_000);
    const missing = await makeGuest({ firstName: "Mira" }); // no arrival answer → gets the arrival reminder
    const flown = await makeGuest({ firstName: "Fynn", arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" }); // has a flight → doesn't
    const lander = await makeGuest({ firstName: "Lars" });
    const reminderTitle = `When do you land? ${uid()}`;
    const res = await admin.post("/api/admin/notify/arrival-reminder", { data: { title: reminderTitle } });
    expect(res.status(), await res.text()).toBe(200);
    const sent = await res.json();
    const reached = sent.parties.flatMap((p: { guests: { firstName: string; lastName: string }[] }) => p.guests.map((x) => x.lastName));
    expect(reached).toContain(missing.lastName);
    expect(reached).not.toContain(flown.lastName);

    // Lars saves a flight → every admin gets an "Arrival update" in their own inbox.
    const gctx = await browser.newContext({ baseURL });
    const gp = await gctx.newPage();
    await loginViaApi(gp, lander.lastName, lander.last4);
    const put = await gp.request.put("/api/me/arrival", { data: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00Z" } });
    expect(put.status()).toBe(200);
    await gctx.close();

    await loginViaApi(page, "Admin");
    await page.goto("/admin#notify");
    const panel = page.getByTestId("admin-notifications");
    await expect(panel).toHaveAttribute("data-hydrated", "true");
    const list = page.getByRole("list", { name: "Notifications" });

    // Filter by the guest who was reminded: their inbox, incl. the reminder addressed to them.
    await panel.getByRole("searchbox", { name: "Filter by guest" }).fill(missing.lastName);
    await panel.getByRole("button", { name: `Show notifications for Mira ${missing.lastName}` }).click();
    await expect(panel.getByTestId("admin-notification-guest")).toContainText(`What Mira ${missing.lastName} can see`);
    const reminder = list.getByTestId("admin-notification").filter({ hasText: reminderTitle });
    await showOlderUntil(page, reminder, { list: "admin-notification-list", button: "admin-notifications-older" });
    await expect(reminder).toHaveCount(1);
    await expect(reminder).toHaveAttribute("data-kind", "arrival-reminder");
    await expect(reminder).toContainText("Arrival reminder");
    await expect(reminder.getByTestId("admin-notification-to")).toContainText("To: ");
    // …and by kind as well: only arrival reminders.
    await panel.getByRole("combobox", { name: "Kind" }).selectOption("arrival-reminder");
    await expect(list).toHaveAttribute("aria-busy", "false");
    await showOlderUntil(page, reminder, { list: "admin-notification-list", button: "admin-notifications-older" });
    await expect(reminder).toHaveCount(1);
    const kinds = await list.getByTestId("admin-notification").evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
    expect(new Set(kinds)).toEqual(new Set(["arrival-reminder"]));

    // A guest with a flight never got it.
    await panel.getByRole("button", { name: "Clear guest filter" }).click();
    await panel.getByRole("searchbox", { name: "Filter by guest" }).fill(flown.lastName);
    await panel.getByRole("button", { name: `Show notifications for Fynn ${flown.lastName}` }).click();
    await expect(panel.getByTestId("admin-notification-guest")).toContainText(`What Fynn ${flown.lastName} can see`);
    await expect(list).toHaveAttribute("aria-busy", "false");
    await expect(list.getByText(reminderTitle)).toHaveCount(0);

    // All notifications (no filters) lists it too.
    await panel.getByRole("button", { name: "Clear guest filter" }).click();
    await panel.getByRole("combobox", { name: "Kind" }).selectOption("");
    await expect(list).toHaveAttribute("aria-busy", "false");
    await showOlderUntil(page, reminder, { list: "admin-notification-list", button: "admin-notifications-older" });
    await expect(reminder).toHaveCount(1);

    // My notifications: the admin's own inbox has Lars's arrival update (not the reminder: Admin isn't on its list
    // unless the Admin party is missing — so don't assert either way on that).
    await panel.getByRole("button", { name: "My notifications" }).click();
    await expect(panel).toHaveAttribute("data-view", "mine");
    const update = list.getByTestId("admin-notification").filter({ hasText: `Arrival: Lars ${lander.lastName}` });
    await showOlderUntil(page, update, { list: "admin-notification-list", button: "admin-notifications-older" });
    await expect(update.first()).toContainText("Arrival update");
    await expect(update.first()).toContainText("QR 528");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  });
});
