import { expect, loginViaApi, test, uid, uniqueIp } from "./support/fixtures";

/**
 * A party's stay, from each guest's room (a room-list room): guests see every room their party is in (their own
 * marked), who else shares a room, rooms grouped by hotel, and their own check-in / check-out on the home timeline.
 * Admins see the rooms in By party and the guests still to be roomed in the Rooms tab.
 */
test.describe("party stay", () => {
  test("a guest in a two-room party sees both rooms (own marked, head count, extra bed); kids are counted as kids", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const party = `Ram's family ${id}`;
    const [a, b] = [`A${id}`, `B${id}`];
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label: a, extraBedNeeded: true, roomNumber: `214-${id}` }, { label: b, floor: 0, roomNumber: `101-${id}` }] } })).status()).toBe(200);
    const common = { partyName: party, partyAdults: 4, partyKids: 2 };
    const ram = await makeGuest({ ...common, firstName: "Ram", room: a });
    const name = (first: string, suffix: string) => ({ firstName: first, lastName: `${ram.lastName}${suffix}` });
    await makeGuest({ ...common, ...name("Divya", "d"), room: a });
    await makeGuest({ ...common, ...name("Indira", "i"), kid: true, room: a });
    await makeGuest({ ...common, ...name("Eshaan", "e"), kid: true, room: a });
    await makeGuest({ ...common, ...name("Geetha", "g"), room: b });
    await makeGuest({ ...common, ...name("Raghavan", "r"), room: b });

    await loginViaApi(page, ram.lastName, ram.last4);
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details")).toContainText(`214-${id}`);
    const list = page.getByTestId("party-room");
    await expect(list).toHaveCount(2);
    await expect(list.nth(0)).toHaveAttribute("data-own", "true");
    await expect(list.nth(0)).toContainText(`Room 214-${id}`);
    await expect(list.nth(0)).toContainText(`Ram ${ram.lastName}, Divya ${ram.lastName}d, Eshaan ${ram.lastName}e, Indira ${ram.lastName}i`);
    await expect(list.nth(0)).toContainText("2 adults, 2 kids · Extra bed");
    await expect(list.nth(1)).not.toHaveAttribute("data-own", "true");
    await expect(list.nth(1)).toContainText(`Geetha ${ram.lastName}g, Raghavan ${ram.lastName}r`);
    await expect(list.nth(1).getByTestId("room-floor")).toHaveText("Ground floor — no stairs");
    await expect(page.getByTestId("room-shared")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  });

  test("a room shared by two parties: each guest sees who they share with; moving one guest removes it", async ({ page, browser, baseURL, makeGuest, admin }, testInfo) => {
    test.slow(); // two guests + admin, several reloads (WebKit in CI is ~4x slower)
    const id = uid();
    const [shared, parents, other] = [`S${id}`, `P${id}`, `O${id}`];
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label: shared }, { label: parents }, { label: other }] } })).status()).toBe(200);
    const swamiParty = `Swaminathan family ${id}`;
    const karthikParty = `Karthik party ${id}`;
    const swami = await makeGuest({ firstName: "Swaminathan", partyName: swamiParty, partyAdults: 3, room: shared });
    await makeGuest({ firstName: "Lakshmi", partyName: swamiParty, lastName: `${swami.lastName}l`, room: parents });
    const karthik = await makeGuest({ firstName: "Karthik", partyName: karthikParty, partyAdults: 1, room: shared });

    // Swaminathan: his room says who he shares it with; his parents' room doesn't.
    await loginViaApi(page, swami.lastName, swami.last4);
    await page.goto("/accommodation");
    const mine = page.locator('[data-testid="party-room"][data-own="true"]');
    await expect(mine.getByTestId("room-shared")).toHaveText(`Sharing with Karthik ${karthik.lastName} (${karthikParty})`);
    await expect(page.getByTestId("party-room").filter({ hasText: "Lakshmi" }).getByTestId("room-shared")).toHaveCount(0);

    // Karthik (another party) sees Swaminathan — and nothing of the parents' room.
    const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const kpage = await ctx.newPage();
    await loginViaApi(kpage, karthik.lastName, karthik.last4);
    await kpage.goto("/accommodation");
    await expect(kpage.getByTestId("room-shared")).toHaveText(`Sharing with Swaminathan ${swami.lastName} (${swamiParty})`);
    await expect(kpage.getByTestId("party-rooms")).not.toContainText("Lakshmi");

    // Admin: the By party card says "Shared with".
    const actx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const apage = await actx.newPage();
    await loginViaApi(apage, "Admin");
    await apage.goto("/admin#guests");
    await apage.getByPlaceholder("Search guests").fill(id);
    await apage.getByRole("button", { name: "By party" }).click();
    const card = apage.locator(`[data-testid="party-group"][data-party="${swamiParty}"]`);
    await expect(card.getByTestId("party-room-shared")).toContainText(`Shared with Karthik ${karthik.lastName} (${karthikParty})`);
    await actx.close();

    // Karthik moves to another room: the link is gone on both sides.
    expect((await admin.post("/api/admin/guests/upsert", { data: { guests: [{ lastName: karthik.lastName, phone: karthik.phone, room: other }] } })).status()).toBe(200);
    await kpage.reload();
    await expect(kpage.getByTestId("party-room")).toHaveCount(1);
    await expect(kpage.getByTestId("room-shared")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("room-shared")).toHaveCount(0);
    await ctx.close();
  });

  test("a party across two hotels: the guest's own stay first, then the party grouped by hotel (with dates that differ)", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const party = `Iyer family ${id}`;
    const hotel = `Palomar ${id}`;
    const [a, p] = [`A${id}`, `P${id}`];
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label: a, roomNumber: `301-${id}` }, { label: p, hotelName: hotel, roomNumber: `12-${id}` }] } })).status()).toBe(200);
    const common = { partyName: party, partyAdults: 4, checkIn: "2026-12-08", checkOut: "2026-12-11" };
    const aparna = await makeGuest({ ...common, firstName: "Aparna", room: a });
    await makeGuest({ ...common, firstName: "Vaisagh", lastName: `${aparna.lastName}v`, room: a });
    const julieta = await makeGuest({ ...common, firstName: "Julieta", lastName: `${aparna.lastName}j`, hotelName: hotel, stayingOnProperty: false, room: p });
    await makeGuest({ ...common, firstName: "Mira", lastName: `${aparna.lastName}m`, hotelName: hotel, stayingOnProperty: false, checkIn: "2026-12-09", checkOut: "2026-12-10" });

    await loginViaApi(page, aparna.lastName, aparna.last4);
    await page.goto("/accommodation");
    const card = page.getByTestId("accommodation-details");
    await expect(card.locator("#stay-title")).toContainText("Fortune Beach Resort");
    await expect(card).toContainText(`301-${id}`);
    await expect(page.getByTestId("party-rooms")).toContainText("Your party");
    const groups = page.getByTestId("room-group");
    await expect(groups).toHaveCount(2);
    await expect(groups.nth(0)).toHaveAttribute("data-hotel", /Fortune Beach Resort/);
    await expect(groups.nth(0).getByTestId("party-room")).toContainText(`Aparna ${aparna.lastName}, Vaisagh ${aparna.lastName}v`);
    await expect(groups.nth(1)).toHaveAttribute("data-hotel", hotel);
    await expect(groups.nth(1).getByTestId("party-room")).toContainText(`Room 12-${id}`);
    // Mira has no room yet: listed under her hotel, with her own dates.
    const mira = groups.nth(1).getByTestId("party-member");
    await expect(mira).toContainText("Mira");
    await expect(mira).toContainText("Wednesday, December 9 – Thursday, December 10");

    // Julieta: her own hotel and room first; the rest of the party at the resort below.
    await page.context().clearCookies();
    await loginViaApi(page, julieta.lastName, julieta.last4);
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details").locator("#stay-title")).toHaveText(hotel);
    await expect(page.getByTestId("accommodation-details")).toContainText(`12-${id}`);
    await expect(page.getByTestId("room-group").nth(0)).toHaveAttribute("data-hotel", hotel);
  });

  test("the home timeline has the guest's own check-in and check-out, linking to /accommodation", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const label = `T${id}`;
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, roomNumber: `44-${id}` }] } })).status()).toBe(200);
    const g = await makeGuest({ firstName: "Chandra", room: label, checkIn: "2026-12-08", checkOut: "2026-12-11" });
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

  test("Rooms tab: guests staying at a hotel without a room yet are listed by party; guests with no stay aren't", async ({ page, makeGuest }) => {
    const id = uid();
    const pending = `Pending party ${id}`;
    const ganesh = await makeGuest({ firstName: "Ganesh", partyName: pending, partyAdults: 3 });
    await makeGuest({ firstName: "Asha", partyName: pending, lastName: ganesh.lastName + "a" });
    await makeGuest({ firstName: "Outside", lastName: `Nostay${id}`, hotelName: null, stayingOnProperty: false });

    await loginViaApi(page, "Admin");
    await page.goto("/admin#rooms");
    const row = page.getByTestId("unroomed-party").filter({ hasText: pending });
    await expect(row).toHaveCount(1);
    await expect(row.getByTestId("unroomed-guest")).toHaveCount(2);
    await expect(row).toContainText(`Ganesh ${ganesh.lastName}`);
    await expect(row).toContainText(`Asha ${ganesh.lastName}a`);
    await expect(page.getByTestId("unroomed-guests")).not.toContainText(`Nostay${id}`);
  });

  test("room needs: entered on the guest (shares a room with: guest chips); the Rooms tab flags a room that doesn't fit and rooms-with apart", async ({ page, makeGuest, admin }) => {
    const id = uid();
    const sahana = await makeGuest({ firstName: "Sahana", partyName: `Naresh ${id}`, partyAdults: 1 });
    const madhuri = await makeGuest({ firstName: "Madhuri", partyName: `Popuri ${id}`, partyAdults: 1 });
    const anu = await makeGuest({ firstName: "Anu", partyName: `Rao ${id}`, partyAdults: 1 });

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

    // Rooms tab: the three are offered together; a ground-floor king room doesn't fit Sahana (a warning, still saved).
    const label = `N${id}`;
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, floor: 0, bedType: "king", roomNumber: `G-${id}` }] } })).status()).toBe(200);
    const put = await admin.post("/api/admin/guests/upsert", { data: { guests: [{ lastName: sahana.lastName, phone: sahana.phone, room: label }] } });
    expect(put.status()).toBe(200);
    expect((await put.json()).results[0].warnings?.room).toContain("needs separate beds");
    await page.goto("/admin#rooms");
    await page.reload(); // (only the hash changed: load the page again for the new room)
    const row = page.locator(`[data-testid="room-row"][data-label="${label}"]`);
    await expect(row.getByTestId("room-needs")).toHaveText(`Needs · ${text}`);
    await expect(row.getByTestId("room-needs-unmet")).toHaveText([
      `⚠ On the ground floor — Sahana ${sahana.lastName} needs the first floor`,
      `⚠ King bed — Sahana ${sahana.lastName} needs separate beds`,
    ]);
    await expect(row.getByTestId("room-apart")).toHaveText([
      `⚠ Sahana ${sahana.lastName} rooms with Madhuri ${madhuri.lastName}, who is not roomed yet`,
      `⚠ Sahana ${sahana.lastName} rooms with Anu ${anu.lastName}, who is not roomed yet`,
    ]);

    expect((await admin.post("/api/admin/rooms", { data: { remove: [label] } })).status()).toBe(200);
  });
});
