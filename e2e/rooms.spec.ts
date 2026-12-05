import { expect, loginViaApi, test, uid } from "./support/fixtures";

/**
 * The room plan (admin → Rooms): rooms with floor / beds / maximum occupancy / hotel number; guests are put in rooms
 * one by one, a full room is refused, an extra-bed need the room doesn't meet is flagged; guests see their room.
 */
test.describe("room list", () => {
  test("admin puts guests in a room in the Rooms tab (extra-bed flag, full room refused); the guest sees their room", async ({ page, browser, baseURL, makeGuest, admin }) => {
    // Labels and party names are unique per test (the e2e database is shared).
    const id = uid();
    const label = `e2e${id}`;
    const party = `The Rao family ${id}`;
    const res = await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 1, bedType: "twin", extraBeds: 0, roomNumber: `R-${id}` }] } });
    expect(res.status(), await res.text()).toBe(200);
    const gautam = await makeGuest({ firstName: "Gautam", partyName: party, partyAdults: 3, needsExtraBed: true });
    const gita = await makeGuest({ firstName: "Gita", partyName: party, lastName: gautam.lastName + "g" });
    const gopi = await makeGuest({ firstName: "Gopi", partyName: party, lastName: gautam.lastName + "p" });

    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await expect(row).toContainText(`Room ${label} · First floor · Twin beds · no extra bed · max 2 adults + 2 kids · hotel no. R-${id}`);
    await expect(row).toContainText("Free");
    await expect(page.getByTestId("unroomed-party").filter({ hasText: party })).toBeVisible();

    const put = async (g: { firstName: string; lastName: string }) => {
      await row.getByLabel(`Put in room ${label}`).selectOption({ label: `${g.firstName} ${g.lastName} (${party})` });
      await row.getByRole("button", { name: "Put in room" }).click();
    };
    await put(gautam);
    await expect(row.getByRole("status")).toHaveText(`Put ${gautam.firstName} ${gautam.lastName} (${party}) in room ${label}.`);
    await expect(row.getByTestId("room-guest")).toHaveCount(1);
    await expect(row).toHaveAttribute("data-assigned", "true");
    await expect(row.getByTestId("room-needs-unmet")).toHaveText(`⚠ No extra bed — Gautam ${gautam.lastName} needs one`);

    // Second adult fits; a third is refused (the room holds 2 adults + 2 kids).
    await put(gita);
    await expect(row.getByTestId("room-guest")).toHaveCount(2);
    await put(gopi);
    await expect(row.getByRole("alert")).toContainText(`Room ${label} is full`);
    await expect(row.getByTestId("room-guest")).toHaveCount(2);

    // The room gets an extra bed: the flag clears.
    await row.getByRole("button", { name: `Edit room ${label}` }).click();
    const form = row.getByTestId("room-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(`Extra bed (room ${label})`).check();
    await form.getByRole("button", { name: "Save room" }).click();
    await expect(row).toContainText(`Room ${label} · First floor · Twin beds · extra bed ·`);
    await expect(row.getByTestId("room-needs-unmet")).toHaveCount(0);

    // Search finds the room by a guest's name; a miss shows "No rooms match."
    const search = page.getByTestId("room-search");
    await search.fill(gita.lastName);
    await expect(page.locator('[data-testid="room-row"]')).toHaveCount(1);
    await expect(row).toBeVisible();
    await search.fill(`zz-nobody-${id}`);
    await expect(page.getByText("No rooms match.")).toBeVisible();
    await search.fill("");

    const ctx = await browser.newContext({ baseURL });
    const gp = await ctx.newPage();
    await loginViaApi(gp, gautam.lastName, gautam.last4);
    await gp.goto("/accommodation");
    const item = gp.getByTestId("party-room");
    await expect(item).toHaveCount(1);
    await expect(item).toHaveAttribute("data-own", "true");
    await expect(item).toContainText(`Room R-${id}`);
    await expect(item).toContainText(`Gita ${gita.lastName}`);
    await expect(item).toContainText("Extra bed");
    await expect(item.getByTestId("room-floor")).toHaveText("First floor — reached by stairs");
    // The couple's own numbering is never shown to guests.
    await expect(item).not.toContainText(label);
    // Gopi has no room yet: listed under the party.
    await expect(gp.getByTestId("party-member")).toContainText([`Gopi ${gopi.lastName}`]);
    await ctx.close();

    // Take Gita out → one guest left.
    await row.getByRole("button", { name: `Take Gita ${gita.lastName} out of room ${label}` }).click();
    await expect(row.getByTestId("room-guest")).toHaveCount(1);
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
    await expect(row).toContainText(`Room ${label} · Ground floor · King bed · no extra bed · max 2 adults + 2 kids · hotel no. G-12`);
  });
});
