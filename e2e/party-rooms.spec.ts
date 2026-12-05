import { expect, loginViaApi, test, uid, uniqueIp } from "./support/fixtures";

/** A party has several rooms (party rooms): guests see every room of their party; admins edit them in By party. */
test.describe("party rooms", () => {
  test("a guest in a two-room party sees both rooms on /accommodation, with their own room marked", async ({ page, browser, baseURL, makeGuest, admin }, testInfo) => {
    // Room numbers are unique per test: rooms with the same number at the same hotel are linked across parties (shared rooms).
    const id = uid();
    const party = `The Sharma family ${id}`;
    const r214 = `214-${id}`;
    const ram = await makeGuest({ firstName: "Ram", partyName: party, partySize: 6, roomNumber: r214 });
    const lakshmi = await makeGuest({ firstName: "Lakshmi", partyName: party, partySize: 6, lastName: ram.lastName + "p" });
    const rooms = [
      { roomNumber: r214, occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true },
      { occupants: "Parents: Raghavan & Lakshmi", people: 2, notes: "Ground floor, near the lift" },
    ];

    // Preview first (nothing written), then apply the same body without dryRun.
    const preview = await admin.post("/api/admin/parties/rooms", { data: { dryRun: true, parties: [{ partyName: party.toUpperCase(), rooms }] } });
    expect(preview.status(), await preview.text()).toBe(200);
    const p = await preview.json();
    expect(p.results[0]).toMatchObject({ action: "update", party: { name: party }, rooms: [{ action: "add" }, { action: "add" }] });
    await loginViaApi(page, ram.lastName, ram.last4);
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details")).toContainText(r214);
    // The dry run saved nothing: no rooms yet — the party list shows the other member from their guest record.
    await expect(page.getByTestId("party-room")).toHaveCount(0);
    await expect(page.getByTestId("party-member")).toHaveText([/Lakshmi/]);

    const applied = await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: party, rooms }] } });
    expect(applied.status(), await applied.text()).toBe(200);

    await page.reload();
    const list = page.getByTestId("party-rooms");
    await expect(list.getByRole("heading", { name: "Your party's rooms" })).toBeVisible();
    const items = list.getByTestId("party-room");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText(`Room ${r214}`);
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
    const id = uid();
    const party = `The Nair family ${id}`;
    const [r301, r302] = [`301-${id}`, `302-${id}`];
    const guest = await makeGuest({ firstName: "Vinod", partyName: party, partySize: 5, roomNumber: r301 });

    // Guest first: no party rooms yet → their own room as before.
    const gctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const gpage = await gctx.newPage();
    await loginViaApi(gpage, guest.lastName, guest.last4);
    await gpage.goto("/accommodation");
    await expect(gpage.getByTestId("accommodation-details")).toContainText(r301);
    await expect(gpage.getByTestId("party-rooms")).toHaveCount(0);

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByPlaceholder("Search guests").fill(guest.lastName);
    await page.getByRole("button", { name: "By party" }).click();
    const card = page.getByTestId("party-group").filter({ hasText: party });
    await expect(card).toHaveCount(1);
    await expect(card.getByTestId("party-rooms-admin")).toContainText(`from guest details: ${r301} (Vinod)`);
    await card.getByRole("button", { name: `Edit rooms of ${party}` }).click();
    const form = card.getByTestId("party-rooms-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel("Room 1 · Room number").fill(r301);
    await form.getByLabel("Room 1 · Who's in it").fill("Vinod, Meera + 1 kid");
    await form.getByLabel("Room 1 · People").fill("3");
    await form.getByRole("button", { name: "Add room" }).click();
    await form.getByLabel("Room 2 · Room number").fill(r302);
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
    await expect(card.getByTestId("party-room-line").nth(1)).toHaveText(`Room ${r302} · Grandparents · 2 people · extra bed`);

    await gpage.reload();
    const items = gpage.getByTestId("party-room");
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toHaveAttribute("data-own", "true");
    await expect(items.nth(1)).toContainText(`Room ${r302}`);
    await expect(items.nth(1)).toContainText("Grandparents");
    await expect(items.nth(1)).toContainText("2 people · Extra bed");
    await gctx.close();
  });

  test("a room shared by two parties: each guest sees who they share with; changing one number removes the link", async ({ page, browser, baseURL, makeGuest, admin }, testInfo) => {
    test.slow(); // two guests + admin, several reloads (WebKit in CI is ~4x slower)
    const id = uid();
    const room = `R${id}`; // unique per test run: parallel tests never use the same room number
    const swamiParty = `Swaminathan family ${id}`;
    const karthikParty = `Karthik party ${id}`;
    const swami = await makeGuest({ firstName: "Swaminathan", partyName: swamiParty, partySize: 3 });
    const karthik = await makeGuest({ firstName: "Karthik", partyName: karthikParty, partySize: 1 });

    const set = (partyName: string, rooms: unknown[], dryRun = false) =>
      admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName, rooms }], ...(dryRun ? { dryRun } : {}) } });
    expect((await set(swamiParty, [{ occupants: "Parents", people: 2 }, { roomNumber: room, occupants: "Swaminathan", people: 1 }])).status()).toBe(200);
    // The second party's preview warns (informational) that the room number is already used.
    const preview = await set(karthikParty, [{ roomNumber: room.toLowerCase(), occupants: "Karthik", people: 1 }], true);
    expect(preview.status()).toBe(200);
    expect((await preview.json()).results[0].warnings).toEqual({
      "rooms.0.roomNumber": `Room ${room.toLowerCase()} is also used by Swaminathan (${swamiParty}): both parties will see they share it.`,
    });
    expect((await set(karthikParty, [{ roomNumber: room.toLowerCase(), occupants: "Karthik", people: 1 }])).status()).toBe(200);

    // Swaminathan: his room says who he shares it with; his parents' room doesn't.
    await loginViaApi(page, swami.lastName, swami.last4);
    await page.goto("/accommodation");
    const mine = page.getByTestId("party-room").filter({ hasText: `Room ${room}` });
    await expect(mine.getByTestId("room-shared")).toHaveText(`Sharing with Karthik (${karthikParty})`);
    await expect(page.getByTestId("party-room").filter({ hasText: "Parents" }).getByTestId("room-shared")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

    // Karthik (another party) sees Swaminathan — and nothing of the parents' room.
    const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const kpage = await ctx.newPage();
    await loginViaApi(kpage, karthik.lastName, karthik.last4);
    await kpage.goto("/accommodation");
    await expect(kpage.getByTestId("room-shared")).toHaveText(`Sharing with Swaminathan (${swamiParty})`);
    await expect(kpage.getByTestId("party-rooms")).not.toContainText("Parents");

    // Admin: the By party card says "Shared with", and the Room list has one line with both parties.
    const actx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const apage = await actx.newPage();
    await loginViaApi(apage, "Admin");
    await apage.goto("/admin#guests");
    await apage.getByPlaceholder("Search guests").fill(id);
    await apage.getByRole("button", { name: "By party" }).click();
    const card = apage.locator(`[data-testid="party-group"][data-party="${swamiParty}"]`);
    await expect(card.getByTestId("party-room-shared")).toHaveText(`· Shared with Karthik (${karthikParty})`);
    const other = apage.locator(`[data-testid="party-group"][data-party="${karthikParty}"]`);
    await expect(other.getByTestId("party-room-shared")).toHaveText(`· Shared with Swaminathan (${swamiParty})`);
    await apage.getByRole("button", { name: "Room list" }).click();
    const line = apage.getByTestId("room-list-row").filter({ hasText: `Room ${room}` });
    await expect(line).toHaveAttribute("data-shared", "true");
    await expect(line.getByTestId("room-list-entry")).toHaveText([`Karthik · ${karthikParty} · 1 person`, `Swaminathan · ${swamiParty} · 1 person`]);
    await actx.close();

    // Karthik moves to another room: the link is gone on both sides.
    expect((await set(karthikParty, [{ roomNumber: `${room}X`, occupants: "Karthik", people: 1 }])).status()).toBe(200);
    await kpage.reload();
    await expect(kpage.getByTestId("party-room")).toContainText(`Room ${room}X`);
    await expect(kpage.getByTestId("room-shared")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("party-room").filter({ hasText: `Room ${room}` }).first()).toBeVisible();
    await expect(page.getByTestId("room-shared")).toHaveCount(0);
    await ctx.close();
  });
  test("guests ticked as kids: the guest's room reads '2 adults, 2 kids'; the admin list marks them as kids", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const party = `Ram's family ${id}`;
    const common = { partyName: party, partySize: 6 };
    const ram = await makeGuest({ ...common, firstName: "Ram" });
    const name = (first: string, suffix: string) => ({ firstName: first, lastName: `${ram.lastName}${suffix}` });
    await makeGuest({ ...common, ...name("Indira", "i"), kid: true });
    await makeGuest({ ...common, ...name("Eshaan", "e"), kid: true });
    const geetha = await makeGuest({ ...common, ...name("Geetha", "g") });
    // Rooms list everyone by full name.
    const rooms = [
      { occupants: `Ram ${ram.lastName}, Divya P, Indira ${ram.lastName}i & Eshaan ${ram.lastName}e`, people: 4, extraBed: true },
      { occupants: `Jagadeeswaran R & Geetha ${geetha.lastName}`, people: 2 },
    ];
    const applied = await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: party, rooms }] } });
    expect(applied.status(), await applied.text()).toBe(200);

    await loginViaApi(page, ram.lastName, ram.last4);
    await page.goto("/accommodation");
    const list = page.getByTestId("party-room");
    await expect(list).toHaveCount(2);
    await expect(list.nth(0)).toHaveAttribute("data-own", "true");
    await expect(list.nth(0)).toContainText("2 adults, 2 kids");
    await expect(list.nth(0)).not.toContainText("4 people");
    await expect(list.nth(1)).toContainText("2 people");

    const res = await admin.get("/api/admin/guests");
    const kids = ((await res.json()).guests as { lastName: string; kid: boolean }[]).filter((g) => g.lastName.startsWith(ram.lastName) && g.kid);
    expect(kids).toHaveLength(2);
  });
  test("a party split across two hotels: rooms grouped under each hotel", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const party = `Aparna and family ${id}`;
    const aparna = await makeGuest({ firstName: "Aparna", partyName: party, partySize: 3, roomNumber: `301-${id}` });
    await makeGuest({ firstName: "Julieta", partyName: party, partySize: 3, lastName: aparna.lastName + "j", hotelName: "The Palomar", stayingOnProperty: false });
    const rooms = [
      { roomNumber: `301-${id}`, occupants: "Aparna, Vaisagh", people: 2 },
      { roomNumber: `12-${id}`, occupants: "Julieta", people: 1, hotelName: "The Palomar" },
    ];
    const applied = await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: party, rooms }] } });
    expect(applied.status(), await applied.text()).toBe(200);

    await loginViaApi(page, aparna.lastName, aparna.last4);
    await page.goto("/accommodation");
    const groups = page.getByTestId("room-group");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toHaveAttribute("data-hotel", /Fortune Beach Resort/);
    await expect(groups.nth(0).getByTestId("party-room")).toHaveCount(1);
    await expect(groups.nth(0)).toContainText("Aparna, Vaisagh");
    await expect(groups.nth(1)).toHaveAttribute("data-hotel", "The Palomar");
    await expect(groups.nth(1)).toContainText("Julieta");
  });
  test("a party across two hotels without party rooms: each guest's own stay comes first, then the others by hotel", async ({ page, makeGuest }) => {
    const id = uid();
    const party = `Iyer family ${id}`;
    const common = { partyName: party, partySize: 3, checkIn: "2026-12-08", checkOut: "2026-12-11" };
    const aparna = await makeGuest({ ...common, firstName: "Aparna", roomNumber: `301-${id}` });
    await makeGuest({ ...common, firstName: "Vaisagh", lastName: `${aparna.lastName}v`, roomNumber: `301-${id}` });
    const julieta = await makeGuest({
      ...common,
      firstName: "Julieta",
      lastName: `${aparna.lastName}j`,
      hotelName: `Palomar ${id}`,
      stayingOnProperty: false,
      roomNumber: `305-${id}`,
      checkIn: "2026-12-09",
      checkOut: "2026-12-10",
    });

    // Aparna: her own stay is the main card; her party below, grouped by hotel (hers first).
    await loginViaApi(page, aparna.lastName, aparna.last4);
    await page.goto("/accommodation");
    const card = page.getByTestId("accommodation-details");
    await expect(card.locator("#stay-title")).toContainText("Fortune Beach Resort");
    await expect(card).toContainText(`301-${id}`);
    await expect(page.getByTestId("party-rooms")).toContainText("Your party");
    const groups = page.getByTestId("room-group");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toHaveAttribute("data-hotel", /Fortune Beach Resort/);
    await expect(groups.nth(0).getByTestId("party-member")).toHaveText([/Vaisagh/]);
    await expect(groups.nth(1)).toHaveAttribute("data-hotel", `Palomar ${id}`);
    const jul = groups.nth(1).getByTestId("party-member");
    await expect(jul).toContainText("Julieta");
    await expect(jul).toContainText(`Room 305-${id}`);
    await expect(jul).toContainText("Wednesday, December 9 – Thursday, December 10"); // her dates differ from Aparna's

    // Julieta: her own hotel and room first; the rest of the party at the resort below.
    await page.context().clearCookies();
    await loginViaApi(page, julieta.lastName, julieta.last4);
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details").locator("#stay-title")).toHaveText(`Palomar ${id}`);
    await expect(page.getByTestId("accommodation-details")).toContainText(`305-${id}`);
    await expect(page.getByTestId("party-member")).toHaveText([/Aparna/, /Vaisagh/]);
  });

  test("the home timeline has the guest's own check-in and check-out, linking to /accommodation", async ({ page, makeGuest }) => {
    const id = uid();
    const g = await makeGuest({ firstName: "Chandra", roomNumber: `44-${id}`, checkIn: "2026-12-08", checkOut: "2026-12-11" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    const checkIn = page.locator('[data-testid="stay-card"][data-kind="check-in"]');
    const checkOut = page.locator('[data-testid="stay-card"][data-kind="check-out"]');
    await expect(checkIn).toContainText("Check in at Fortune Beach Resort");
    await expect(checkIn).toContainText("2:00 PM");
    await expect(checkIn).toContainText(`Room 44-${id}`);
    await expect(checkOut).toContainText("Check out of Fortune Beach Resort");
    await expect(checkOut).toContainText("11:00 AM");
    // Each sits under its own day.
    await expect(page.locator('section[aria-labelledby^="day-"]').filter({ has: checkIn })).toContainText("December 8");
    await expect(page.locator('section[aria-labelledby^="day-"]').filter({ has: checkOut })).toContainText("December 11");
    await checkIn.getByTestId("stay-card-link").click();
    await expect(page).toHaveURL(/\/accommodation$/);
    await expect(page.getByTestId("accommodation-details")).toContainText(`44-${id}`);
  });

  test("Room list: parties staying at a hotel with no rooms entered yet are listed; guests with no stay aren't", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const roomed = `Roomed party ${id}`;
    const pending = `Pending party ${id}`;
    await makeGuest({ firstName: "Rita", partyName: roomed, partySize: 2 });
    const ganesh = await makeGuest({ firstName: "Ganesh", partyName: pending, partySize: 3 });
    await makeGuest({ firstName: "Asha", partyName: pending, lastName: ganesh.lastName + "a" });
    await makeGuest({ firstName: "Outside", lastName: `Nostay${id}`, hotelName: null, stayingOnProperty: false });
    expect((await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: roomed, rooms: [{ occupants: "Rita", people: 2 }] }] } })).status()).toBe(200);

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByRole("button", { name: "Room list" }).click();
    await page.getByPlaceholder("Search guests").fill(id);
    await expect(page.getByTestId("room-list-row")).toHaveCount(1); // the roomed party's room, to be assigned
    const rows = page.getByTestId("party-without-rooms");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(`${pending} · Fortune Beach Resort, ECR Chennai · 3 people`);
    await expect(rows).toContainText(`Ganesh ${ganesh.lastName}, Asha ${ganesh.lastName}a`);
    await expect(page.getByTestId("parties-without-rooms")).not.toContainText("Nostay");
  });

  test("room needs: entered on the guest (shares a room with: guest chips); the Room list joins all of them, flags a room that doesn't fit or is too full", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const nPar = `Naresh ${id}`;
    const pPar = `Popuri ${id}`;
    const rPar = `Rao ${id}`;
    const sahana = await makeGuest({ firstName: "Sahana", partyName: nPar, partySize: 1 });
    const madhuri = await makeGuest({ firstName: "Madhuri", partyName: pPar, partySize: 1 });
    const anu = await makeGuest({ firstName: "Anu", partyName: rPar, partySize: 1 });
    const rooms = {
      parties: [
        { partyName: nPar, rooms: [{ occupants: "Sahana", people: 1 }] },
        { partyName: pPar, rooms: [{ occupants: "Madhuri", people: 1 }] },
        { partyName: rPar, rooms: [{ occupants: "Anu", people: 1 }] },
      ],
    };
    expect((await admin.post("/api/admin/parties/rooms", { data: rooms })).status()).toBe(200);

    // The admin enters Sahana's needs in her guest form: Madhuri and Anu as chips (only real guests can be added).
    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByPlaceholder("Search guests").fill(sahana.lastName);
    const name = `Sahana ${sahana.lastName}`;
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    const form = page.getByRole("form", { name: `Edit ${name}` });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    const needs = form.getByTestId("guest-room-needs-form");
    await needs.getByLabel("Floor").selectOption("first");
    const withInput = needs.getByLabel("Shares a room with (other guests)");
    await withInput.fill("Nobody Atall");
    await withInput.press("Enter");
    await expect(needs.getByText("Pick a guest from the list")).toBeVisible();
    await expect(needs.getByTestId("rooms-with-chip")).toHaveCount(0);
    await withInput.fill(`madhuri ${madhuri.lastName.toLowerCase()}`);
    await withInput.fill(`Anu ${anu.lastName}`);
    await expect(needs.getByTestId("rooms-with-chip")).toHaveText([`Madhuri ${madhuri.lastName}×`, `Anu ${anu.lastName}×`]);
    await expect(withInput).toHaveValue("");
    // × removes a chip; it can be picked again.
    await needs.getByRole("button", { name: `Remove Anu ${anu.lastName}` }).click();
    await expect(needs.getByTestId("rooms-with-chip")).toHaveText([`Madhuri ${madhuri.lastName}×`]);
    await withInput.fill(`Anu ${anu.lastName}`);
    await expect(needs.getByTestId("rooms-with-chip")).toHaveCount(2);
    await needs.getByLabel("Separate beds").check();
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(form.getByRole("status")).toHaveText(`Saved ${name}.`);
    const text = `first floor (one flight up), separate beds; rooms with Madhuri ${madhuri.lastName}, Anu ${anu.lastName}`;
    await expect(page.locator("li", { hasText: name }).getByTestId("guest-room-needs")).toHaveText(`Room needs: ${text}`);

    // Room list: all three parties' rooms are one room (not assigned yet), with Sahana's needs.
    await page.getByRole("button", { name: "Room list" }).click();
    await page.getByPlaceholder("Search guests").fill(id);
    const row = page.getByTestId("room-list-row");
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("room-list-entry")).toHaveCount(3);
    await expect(row.getByTestId("room-needs")).toHaveText(`Needs · Sahana ${sahana.lastName}: ${text}`);
    await expect(row.getByTestId("room-needs-unmet")).toHaveCount(0);

    // A ground-floor king room for 2 doesn't fit (floor, beds) and is too full: flagged; the others follow Sahana's room.
    const label = `N${id}`;
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 0, bedType: "king", maxAdults: 2, maxKids: 0, roomNumber: `G-${id}` }] } })).status()).toBe(200);
    const put = await admin.post("/api/admin/parties/rooms", { data: { parties: [{ partyName: nPar, rooms: [{ occupants: "Sahana", people: 1, room: label }] }] } });
    expect((await put.json()).results[0].warnings).toMatchObject({
      "rooms.0.needs": expect.stringContaining("needs separate beds"),
      "rooms.0.capacity": `Room ${label}: 3 adults — room holds 2 adults.`,
    });
    await page.reload();
    await page.getByRole("button", { name: "Room list" }).click();
    await page.getByPlaceholder("Search guests").fill(id);
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(`Room G-${id}`);
    await expect(row.getByTestId("room-over-capacity")).toHaveText("⚠ 3 adults — room holds 2 adults");
    await expect(row.getByTestId("room-needs-unmet")).toHaveText([
      `⚠ On the ground floor — Sahana ${sahana.lastName} needs the first floor`,
      `⚠ King bed — Sahana ${sahana.lastName} needs separate beds`,
    ]);

    expect((await admin.post("/api/admin/rooms", { data: { remove: [label] } })).status()).toBe(200);
  });
});
