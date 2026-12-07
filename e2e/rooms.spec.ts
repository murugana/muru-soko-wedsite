import { expect, loginViaApi, test, uid } from "./support/fixtures";

/**
 * The room plan (admin → Rooms): rooms with floor / beds / hotel number; guests are put in rooms several at a time
 * (ticked in a picker). "Extra bed needed" is the room's own tick box: it ticks itself for a 3rd adult or any kid and
 * the admin can tick / untick it (shown in the Directory and to guests); a room fuller than its beds + extra bed is
 * flagged (never refused). Guests see their room.
 */
test.describe("room list", () => {
  test("admin puts guests in a room in the Rooms tab (extra bed ticks itself, admin ticks / unticks, over capacity flagged); the Directory and the guest see it", async ({ page, browser, baseURL, makeGuest, admin }) => {
    test.slow(); // four put-in-room rounds, the Directory and a guest login (WebKit in CI took 38–48s of the 45s)
    // Labels and party names are unique per test (the e2e database is shared).
    const id = uid();
    const label = `e2e${id}`;
    const party = `The Rao family ${id}`;
    const res = await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 1, bedType: "twin", roomNumber: `R-${id}` }] } });
    expect(res.status(), await res.text()).toBe(200);
    const gautam = await makeGuest({ firstName: "Gautam", partyName: party, partyAdults: 4 });
    const gita = await makeGuest({ firstName: "Gita", partyName: party, lastName: gautam.lastName + "g" });
    const gopi = await makeGuest({ firstName: "Gopi", partyName: party, lastName: gautam.lastName + "p" });
    const gowri = await makeGuest({ firstName: "Gowri", partyName: party, lastName: gautam.lastName + "w" });

    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await expect(row).toContainText(`Room ${label} · First floor · Twin beds · no extra bed · beds for 2 adults · hotel no. R-${id}`);
    await expect(row).toContainText("Free");
    await expect(page.getByTestId("unroomed-party").filter({ hasText: party })).toBeVisible();

    const put = async (gs: { firstName: string; lastName: string }[], count: number) => {
      const picker = row.getByTestId("room-put-picker");
      await picker.locator("summary").click();
      for (const g of gs) await picker.getByRole("checkbox", { name: `${g.firstName} ${g.lastName} (${party})`, exact: true }).check();
      await expect(picker.getByTestId("room-put-chosen")).toHaveText(gs.map((g) => `${g.firstName} ${g.lastName}`).join(", "));
      await row.getByRole("button", { name: "Put in room", exact: true }).click();
      await expect(row.getByRole("status")).toHaveText(`Put ${gs.map((g) => `${g.firstName} ${g.lastName}`).join(", ")} in room ${label}.`);
      await expect(row.getByTestId("room-guest")).toHaveCount(count);
    };
    // Two guests in one go.
    await put([gautam, gita], 2);
    await expect(row).toHaveAttribute("data-assigned", "true");
    // Two adults: the beds are enough.
    await expect(row).toContainText("Twin beds · no extra bed · beds for 2 adults");
    await expect(row.getByTestId("room-needs-unmet")).toHaveCount(0);

    const tick = row.getByRole("checkbox", { name: `Extra bed needed (room ${label})` });
    await expect(tick).not.toBeChecked();
    // A 3rd adult: "Extra bed needed" ticks itself; the header lists the room.
    await put([gopi], 3);
    await expect(row).toContainText("Twin beds · extra bed needed · beds for 2 adults");
    await expect(tick).toBeChecked();
    await expect(page.getByTestId("room-extra-bed-list")).toContainText(`room ${label}`);
    await expect(row.getByTestId("room-needs-unmet")).toHaveCount(0);
    await expect(row.getByTestId("room-over-capacity")).toHaveCount(0);

    // A 4th adult is still put in (never refused), and the room is flagged.
    await put([gowri], 4);
    await expect(row.getByTestId("room-over-capacity")).toHaveText("⚠ 4 adults — room sleeps 2 adults + an extra bed (1 adult or 2 kids)");
    await row.getByRole("button", { name: `Take Gowri ${gowri.lastName} out of room ${label}` }).click();
    await expect(row.getByTestId("room-guest")).toHaveCount(3);
    await expect(row.getByTestId("room-over-capacity")).toHaveCount(0);

    // The Directory shows it for everyone in the room.
    await page.getByRole("tab", { name: "Directory" }).click();
    const dir = page.getByTestId("guest-directory");
    await dir.getByRole("searchbox", { name: "Search the directory" }).fill(`${id} extra bed`);
    await expect(dir.getByTestId("directory-row")).toHaveCount(3);
    await expect(dir.getByTestId("directory-extra-bed")).toHaveText(["Yes", "Yes", "Yes"]);
    await page.getByRole("tab", { name: "Rooms" }).click();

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
    // Gowri has no room: listed under the party.
    await expect(gp.getByTestId("party-member")).toContainText([`Gowri ${gowri.lastName}`]);
    await ctx.close();

    // The admin unticks it (e.g. the 3rd is a baby): the choice sticks; "Automatic again" goes back to the rule.
    await tick.uncheck();
    await expect(row.getByRole("status")).toHaveText(`Room ${label}: extra bed not needed.`);
    await expect(row).toContainText("Twin beds · no extra bed (your choice) · beds for 2 adults");
    await expect(tick).not.toBeChecked();
    await row.getByRole("button", { name: `Extra bed automatic again (room ${label})` }).click();
    await expect(row.getByRole("status")).toHaveText(`Room ${label}: extra bed is automatic again (now needed).`);
    await expect(row).toContainText("Twin beds · extra bed needed · beds for 2 adults");
    await expect(tick).toBeChecked();
  });

  test("admin edits a room's details in the Rooms tab (an empty room ticked for an extra bed keeps the tick)", async ({ page, admin }) => {
    const label = `e2e${uid()}`;
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 0, extraBedNeeded: true }] } })).status()).toBe(200);
    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await expect(row).toContainText("Ground floor · extra bed needed (your choice) · beds for 2 adults");
    await expect(row.getByRole("checkbox", { name: `Extra bed needed (room ${label})` })).toBeChecked();
    await expect(page.getByTestId("room-extra-bed-list")).toContainText(`room ${label}`);
    await row.getByRole("button", { name: `Edit room ${label}` }).click();
    const form = row.getByTestId("room-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(`Bed type (room ${label})`).selectOption("king");
    await form.getByLabel(`Hotel's room number (room ${label})`).fill("G-12");
    await form.getByRole("button", { name: "Save room" }).click();
    await expect(row).toContainText(`Room ${label} · Ground floor · King bed · extra bed needed (your choice) · beds for 2 adults · hotel no. G-12`);
  });

  test("adding a room: Hotel is a dropdown of the Hotels tab (the wedding resort first); editing keeps the hotel", async ({ page, admin }) => {
    const id = uid();
    const hotel = `Palm Court ${id}`;
    const label = `e2e${id}`;
    expect((await admin.post("/api/admin/hotels", { data: { name: hotel } })).status()).toBe(201);
    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const add = page.getByTestId("room-form").filter({ has: page.getByLabel("Room (your number) (new room)") });
    await expect(add).toHaveAttribute("data-hydrated", "true");
    const pick = add.getByLabel("Hotel (new room)");
    // The wedding resort is first (and the default); the other hotels come from the Hotels tab.
    await expect(pick.locator("option").first()).toHaveText("Fortune Beach Resort, ECR Chennai (the wedding resort)");
    await expect(pick).toHaveValue("");
    await expect(pick.locator("option", { hasText: hotel })).toHaveCount(1);
    await add.getByLabel("Room (your number) (new room)").fill(label);
    await pick.selectOption(hotel);
    await add.getByRole("button", { name: "Add room" }).click();
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await expect(row).toContainText(`Room ${label} · ${hotel} · no extra bed`);

    await row.getByRole("button", { name: `Edit room ${label}` }).click();
    const form = row.getByTestId("room-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await expect(form.getByLabel(`Hotel (room ${label})`)).toHaveValue(hotel);
    // Back to the wedding resort: no hotel name on the room.
    await form.getByLabel(`Hotel (room ${label})`).selectOption("");
    await form.getByRole("button", { name: "Save room" }).click();
    await expect(row).toContainText(`Room ${label} · no extra bed`);
    await expect(row).not.toContainText(hotel);
  });
});
