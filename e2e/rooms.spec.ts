import { expect, loginViaApi, test, uid } from "./support/fixtures";

/** The room list (admin → Rooms): rooms with floor / beds / hotel number; party rooms are assigned to them. */
test.describe("room list", () => {
  test("admin assigns a party to a room in the Rooms tab; the guest sees its hotel number, floor and extra bed", async ({ page, browser, baseURL, makeGuest, admin }) => {
    // Labels and party names are unique per test (the e2e database is shared).
    const id = uid();
    const label = `e2e${id}`;
    const party = `The Rao family ${id}`;
    const res = await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 1, bedType: "twin", extraBeds: 1, roomNumber: `R-${id}` }] } });
    expect(res.status(), await res.text()).toBe(200);
    const g = await makeGuest({ firstName: "Gautam", partyName: party, partySize: 3 });

    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await expect(row).toContainText(`Room ${label} · First floor · Twin beds · 1 extra bed · hotel no. R-${id}`);
    await expect(row).toContainText("Free");
    await row.getByLabel(`Assign to room ${label}`).selectOption({ label: `${party} · new room` });
    await row.getByRole("button", { name: "Assign" }).click();
    await expect(row.getByRole("status")).toHaveText(`Assigned ${party}.`);
    await expect(row.getByTestId("room-entry")).toContainText(party);
    await expect(row).toHaveAttribute("data-assigned", "true");

    // Search finds the room by a guest's name (not just the party name); a miss shows "No rooms match."
    const search = page.getByTestId("room-search");
    await search.fill(g.lastName);
    await expect(page.locator('[data-testid="room-row"]')).toHaveCount(1);
    await expect(row).toBeVisible();
    await search.fill(`zz-nobody-${id}`);
    await expect(page.getByText("No rooms match.")).toBeVisible();
    await search.fill("");

    const ctx = await browser.newContext({ baseURL });
    const gp = await ctx.newPage();
    await loginViaApi(gp, g.lastName, g.last4);
    await gp.goto("/accommodation");
    const item = gp.getByTestId("party-room");
    await expect(item).toHaveCount(1);
    await expect(item).toContainText(`Room R-${id}`);
    await expect(item).toContainText("Extra bed");
    await expect(item.getByTestId("room-floor")).toHaveText("First floor — reached by stairs");
    // The couple's own numbering is never shown to guests.
    await expect(item).not.toContainText(label);
    await ctx.close();

    // Unassign → the room is free again.
    await row.getByRole("button", { name: `Unassign ${party} from room ${label}` }).click();
    await expect(row).toContainText("Free");
  });

  test("admin edits a room's details in the Rooms tab", async ({ page, admin }) => {
    const label = `e2e${uid()}`;
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 0 }] } })).status()).toBe(200);
    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await row.getByRole("button", { name: `Edit room ${label}` }).click();
    const form = row.getByTestId("room-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(`Bed type (room ${label})`).selectOption("king");
    await form.getByLabel(`Hotel's room number (room ${label})`).fill("G-12");
    await form.getByRole("button", { name: "Save room" }).click();
    await expect(row).toContainText(`Room ${label} · Ground floor · King bed · no extra bed · hotel no. G-12`);
  });
});
