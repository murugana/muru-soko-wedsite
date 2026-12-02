import { expect, loginViaApi, test, uid, uniqueIp } from "./support/fixtures";

/** A party has several rooms (party rooms): guests see every room of their party; admins edit them in By party. */
test.describe("party rooms", () => {
  test("a guest in a two-room party sees both rooms on /accommodation, with their own room marked", async ({ page, browser, baseURL, makeGuest, admin }, testInfo) => {
    const party = `The Sharma family ${uid()}`;
    const ram = await makeGuest({ firstName: "Ram", partyName: party, partySize: 6, roomNumber: "214" });
    const lakshmi = await makeGuest({ firstName: "Lakshmi", partyName: party, partySize: 6, lastName: ram.lastName + "p" });
    const rooms = [
      { roomNumber: "214", occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true },
      { occupants: "Parents: Raghavan & Lakshmi", people: 2, notes: "Ground floor, near the lift" },
    ];

    // Preview first (nothing written), then apply the same body without dryRun.
    const preview = await admin.post("/api/admin/parties/rooms", { data: { dryRun: true, parties: [{ partyName: party.toUpperCase(), rooms }] } });
    expect(preview.status(), await preview.text()).toBe(200);
    const p = await preview.json();
    expect(p.results[0]).toMatchObject({ action: "update", party: { name: party }, rooms: [{ action: "add" }, { action: "add" }] });
    await loginViaApi(page, ram.lastName, ram.last4);
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details")).toContainText("214");
    await expect(page.getByTestId("party-rooms")).toHaveCount(0); // the dry run saved nothing

    const applied = await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: party, rooms }] } });
    expect(applied.status(), await applied.text()).toBe(200);

    await page.reload();
    const list = page.getByTestId("party-rooms");
    await expect(list.getByRole("heading", { name: "Your party's rooms" })).toBeVisible();
    const items = list.getByTestId("party-room");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText("Room 214");
    await expect(items.nth(0)).toContainText("Ram, Priya + 2 kids");
    await expect(items.nth(0)).toContainText("4 people · Extra bed");
    await expect(items.nth(0)).toHaveAttribute("data-own", "true");
    await expect(items.nth(0)).toContainText("Your room");
    await expect(items.nth(1)).toContainText("Room to be assigned");
    await expect(items.nth(1)).toContainText("Parents: Raghavan & Lakshmi");
    await expect(items.nth(1)).toContainText("Ground floor, near the lift");
    await expect(items.nth(1)).not.toHaveAttribute("data-own", "true");
    // The card keeps its layout: hotel heading and the party line are still there.
    const card = page.getByTestId("accommodation-details");
    await expect(card.getByRole("heading", { name: "Fortune Beach Resort, ECR Chennai" })).toBeVisible();
    await expect(card).toContainText(`${party} · 6 people`);
    // No horizontal overflow at phone width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    // The other member (no room number of their own) gets their room found by first name.
    const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const other = await ctx.newPage();
    await loginViaApi(other, lakshmi.lastName, lakshmi.last4);
    await other.goto("/accommodation");
    const otherItems = other.getByTestId("party-room");
    await expect(otherItems).toHaveCount(2);
    await expect(otherItems.nth(1)).toHaveAttribute("data-own", "true");
    await expect(otherItems.nth(0)).not.toHaveAttribute("data-own", "true");
    await ctx.close();
  });

  test("admin adds a room in By party (preview → save); the guest sees it after a reload", async ({ page, browser, baseURL, makeGuest }, testInfo) => {
    const party = `The Nair family ${uid()}`;
    const guest = await makeGuest({ firstName: "Vinod", partyName: party, partySize: 5, roomNumber: "301" });

    // Guest first: no party rooms yet → their own room as before.
    const gctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const gpage = await gctx.newPage();
    await loginViaApi(gpage, guest.lastName, guest.last4);
    await gpage.goto("/accommodation");
    await expect(gpage.getByTestId("accommodation-details")).toContainText("301");
    await expect(gpage.getByTestId("party-rooms")).toHaveCount(0);

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByPlaceholder("Search guests").fill(guest.lastName);
    await page.getByRole("button", { name: "By party" }).click();
    const card = page.getByTestId("party-group").filter({ hasText: party });
    await expect(card).toHaveCount(1);
    await expect(card.getByTestId("party-rooms-admin")).toContainText("from guest details: 301 (Vinod)");
    await card.getByRole("button", { name: `Edit rooms of ${party}` }).click();
    const form = card.getByTestId("party-rooms-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel("Room 1 · Room number").fill("301");
    await form.getByLabel("Room 1 · Who's in it").fill("Vinod, Meera + 1 kid");
    await form.getByLabel("Room 1 · People").fill("3");
    await form.getByRole("button", { name: "Add room" }).click();
    await form.getByLabel("Room 2 · Room number").fill("302");
    await form.getByLabel("Room 2 · Who's in it").fill("Grandparents");
    await form.getByLabel("Room 2 · People").fill("2");
    await form.getByLabel("Room 2 · Extra bed").check();
    await expect(form.getByRole("button", { name: "Save rooms" })).toBeDisabled();
    await form.getByRole("button", { name: "Preview changes" }).click();
    await expect(form.getByTestId("party-rooms-preview")).toHaveText(/Preview: 2 room changes/);
    await expect(form.getByTestId("party-room-edit").nth(1)).toHaveAttribute("data-change", "add");
    await form.getByRole("button", { name: "Save rooms" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Saved the rooms" })).toHaveText(`Saved the rooms of ${party}.`);
    await expect(card).toHaveAttribute("data-rooms", "2");
    await expect(card.getByTestId("party-room-line").nth(1)).toHaveText("Room 302 · Grandparents · 2 people · extra bed");

    await gpage.reload();
    const items = gpage.getByTestId("party-room");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toHaveAttribute("data-own", "true");
    await expect(items.nth(1)).toContainText("Room 302");
    await expect(items.nth(1)).toContainText("Grandparents");
    await expect(items.nth(1)).toContainText("2 people · Extra bed");
    await gctx.close();
  });
});
