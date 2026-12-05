import { expect, loginViaApi, test, uid } from "./support/fixtures";

/** Admin → Directory (every guest in one place), the "manager" role and "View as guest" (admins only, bottom of every page). */
test.describe("directory, manager role, view as guest", () => {
  test("Directory lists a guest with room, shared, extra bed and first floor; search and By room", async ({ page, admin, makeGuest }) => {
    const id = uid();
    const label = `d${id}`;
    const party = `The Dir family ${id}`;
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 1, roomNumber: `F-${id}` }] } })).status()).toBe(200);
    const g = await makeGuest({ firstName: "Dina", partyName: party });
    const rooms = await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: party, rooms: [{ occupants: "Dina", people: 1, extraBed: true, room: label }] }] } });
    expect(rooms.status(), await rooms.text()).toBe(200);

    await loginViaApi(page, "Admin");
    await page.goto("/admin#directory");
    const dir = page.getByTestId("guest-directory");
    await dir.getByRole("searchbox", { name: "Search the directory" }).fill(id);
    const row = dir.getByTestId("directory-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(`Dina ${g.lastName}`);
    await expect(row).toContainText(`Room ${label} · hotel no. F-${id}`);
    await expect(row).toContainText("First floor");
    await expect(row).toHaveAttribute("data-first-floor", "true");
    await expect(dir.getByTestId("directory-group")).toHaveAttribute("data-group", party);

    // Search by a word of another field, and group by room.
    await dir.getByRole("searchbox", { name: "Search the directory" }).fill(`F-${id} first floor`);
    await expect(row).toHaveCount(1);
    await dir.getByRole("button", { name: "By room" }).click();
    await expect(dir.getByTestId("directory-group")).toHaveAttribute("data-group", `Room ${label} · hotel no. F-${id}`);
    await expect(row).toContainText(party);
    // No sideways scrolling of the page at phone width (the table scrolls inside its card).
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });

  test("Directory shows when guests arrive and groups them by landing day + hour", async ({ page, makeGuest }) => {
    const id = uid();
    const party = `The Arr family ${id}`;
    const flyer = await makeGuest({ firstName: "Fia", partyName: party });
    const partner = await makeGuest({ firstName: "Pax", partyName: party });
    // Fia enters the party's flight: lands Tue Dec 8, 3:05 AM IST (= Dec 7 21:35 UTC).
    await loginViaApi(page, flyer.lastName, flyer.last4);
    const put = await page.request.put("/api/me/arrival", { data: { flightNumber: "EK 544", arrivalAt: "2026-12-07T21:35:00.000Z" } });
    expect(put.status(), await put.text()).toBe(200);
    await page.request.post("/api/auth/logout");

    await loginViaApi(page, "Admin");
    await page.goto("/admin#directory");
    const dir = page.getByTestId("guest-directory");
    await dir.getByRole("searchbox", { name: "Search the directory" }).fill(id);
    await expect(dir.getByTestId("directory-row")).toHaveCount(2);
    const pax = dir.getByTestId("directory-row").filter({ hasText: `Pax ${partner.lastName}` });
    await expect(pax.getByTestId("directory-arrival")).toContainText("EK 544 · Tue, Dec 8, 3:05 AM IST");
    await expect(pax.getByTestId("directory-arrival")).toContainText(`entered by Fia ${flyer.lastName}`);
    await dir.getByRole("button", { name: "By arrival" }).click();
    await expect(dir).toHaveAttribute("data-view", "arrival");
    await expect(dir.getByTestId("directory-group")).toHaveAttribute("data-group", "Tue, Dec 8 · 3 AM – 4 AM IST");
    // Under the day + hour heading, the flight and time sit next to the name.
    await expect(pax.getByTestId("directory-arrival")).toContainText("EK 544 · 3:05 AM");
    // Search by flight number too.
    await dir.getByRole("searchbox", { name: "Search the directory" }).fill(`${id} ek 544`);
    await expect(dir.getByTestId("directory-row")).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });

  test("a manager sees /admin without any edit controls, and can't change anything", async ({ page, makeGuest }) => {
    const v = await makeGuest({ firstName: "Vic", role: "manager" });
    await loginViaApi(page, v.lastName, v.last4);
    await page.goto("/admin#events");
    await expect(page.getByTestId("admin-read-only")).toBeVisible();
    await expect(page.getByTestId("admin-view-as")).toHaveCount(0);
    expect((await page.request.get("/api/admin/view-as")).status()).toBe(403);
    await expect(page.getByRole("tab", { name: "Directory" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Test" })).toHaveCount(0);
    await expect(page.getByTestId("admin-event-form")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Edit / })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Delete / })).toHaveCount(0);
    // Guests tab: read-only (no form, no Edit / Remove, no table), phone numbers hidden (a phone ending is a login),
    // and "Remind missing guests" works. The guest-details API stays admins-only.
    await page.getByRole("tab", { name: "Guests" }).click();
    const list = page.getByRole("tabpanel");
    await expect(list.getByText(`${v.firstName} ${v.lastName}`).first()).toBeVisible();
    await expect(list.getByTestId("guest-can-login").first()).toBeVisible();
    expect(await list.innerText()).not.toContain(v.phone);
    await expect(page.getByTestId("admin-guest-form")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Add guests (table)" })).toHaveCount(0);
    await expect(list.getByRole("button", { name: /^(Edit|Remove) / })).toHaveCount(0);
    await list.getByTestId("arrival-reminder").getByRole("button", { name: "Remind missing guests" }).click();
    await expect(page.getByTestId("arrival-reminder-reach")).toBeVisible();
    expect((await page.request.get("/api/admin/guests")).status()).toBe(403);
    await page.getByRole("tab", { name: "Notify" }).click();
    await expect(page.getByTestId("admin-notify-form")).toHaveCount(0);
    await expect(page.getByTestId("admin-notifications")).toBeVisible();

    // The server refuses changes even if the page is bypassed.
    const res = await page.request.post("/api/admin/hotels", { data: { name: `Nope ${uid()}` } });
    expect(res.status()).toBe(403);

    // The menu offers the Admin page.
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: "Admin" })).toBeVisible();
  });

  test("admin views the site as a guest (read-only), then stops", async ({ page, makeGuest }) => {
    const g = await makeGuest({ firstName: "Gita" });
    await loginViaApi(page, "Admin");
    // Not in Admin → Test any more: below everything on every page, for admins only.
    await page.goto("/admin#test");
    await expect(page.getByRole("tabpanel").getByTestId("view-as-guest")).toHaveCount(0);
    await page.goto("/travel");
    const box = page.getByTestId("admin-view-as").getByTestId("view-as-guest");
    await expect(box).toBeVisible();
    // It sits after the footer.
    const below = await page.evaluate(() => {
      const footer = document.querySelector("footer")!;
      const panel = document.querySelector('[data-testid="admin-view-as"]')!;
      return !!(footer.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(below).toBe(true);
    await box.getByLabel("View as guest").selectOption({ label: `Gita ${g.lastName}` });
    await box.getByRole("button", { name: "View as this guest" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("Vanakkam, Gita")).toBeVisible();

    // Saving anything as them is refused.
    const put = await page.request.put("/api/me/arrival", { data: { selfArranged: true } });
    expect(put.status()).toBe(403);

    // The menu says who is logged in and who they are viewing as; "Viewing as" jumps to the panel at the bottom.
    await page.getByTestId("menu-button").click();
    const panel = page.getByTestId("menu-panel");
    await expect(panel.getByTestId("menu-logged-in")).toHaveText("Logged in: Admin Admin");
    await expect(panel.getByTestId("menu-viewing-as")).toHaveText(`Viewing as Gita ${g.lastName}`);
    await panel.getByTestId("menu-viewing-as").click();
    await expect(page).toHaveURL(/#view-as$/);
    await expect(page.getByTestId("view-as-guest")).toHaveAttribute("data-viewing", /.+/);
    await expect(page.getByTestId("view-as-guest")).toContainText(`Viewing as Gita ${g.lastName}`);
    await page.getByRole("button", { name: "Stop viewing as guest" }).click();
    await expect(page.getByTestId("view-as-guest")).toHaveAttribute("data-viewing", "");
    // Stopping refreshes the page by itself (a full load on WebKit), so wait for it instead of navigating again —
    // a page.goto here races that refresh ("navigation interrupted by another navigation").
    await expect(page.getByText("Vanakkam, Gita")).toHaveCount(0);
    await expect(page.getByText("Vanakkam, Admin")).toBeVisible();
    await page.waitForLoadState("load");
    // Not viewing as anyone: only "Logged in" shows.
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByTestId("menu-logged-in")).toHaveText("Logged in: Admin Admin");
    await expect(page.getByTestId("menu-panel").getByTestId("menu-viewing-as")).toHaveCount(0);
  });
});
