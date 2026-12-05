import { expect, loginViaApi, test, uid } from "./support/fixtures";

test.describe("party, accommodation and arrival details", () => {
  test("the accommodation card shows party, people, room, extra bed and check-out date + time", async ({ page, admin, makeGuest }) => {
    const party = `The Sharma family ${uid()}`;
    const label = `A${uid()}`.slice(0, 20);
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, extraBeds: 1, roomNumber: "305" }] } })).status()).toBe(200);
    const g = await makeGuest({ partyName: party, partyAdults: 2, needsExtraBed: true, room: label, checkIn: "2026-12-08", checkOut: "2026-12-11" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const d = page.getByTestId("accommodation-details");
    await expect(d).toContainText("Party");
    await expect(d).toContainText(`${party} · 2 people`);
    await expect(d).toContainText("305");
    await expect(d).toContainText("Extra bed");
    await expect(d.getByText("Yes", { exact: true })).toBeVisible();
    await expect(d).toContainText("Friday, December 11, 11:00 AM");
    await expect(page.getByText("original government photo ID")).toBeVisible();
    await expect(page.getByText(/Muru & Soko wedding/)).toHaveCount(0);
  });

  test("no extra bed row unless one is arranged", async ({ page, makeGuest }) => {
    const g = await makeGuest({ partyAdults: 1 });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const d = page.getByTestId("accommodation-details");
    await expect(d).toContainText("1 person");
    await expect(d).not.toContainText("Extra bed");
  });

  test("home banner asks for flight details until someone in the party adds them for them on /travel", async ({ page, browser, baseURL, makeGuest }) => {
    const party = `The Rao family ${uid()}`;
    const first = await makeGuest({ firstName: "Anil", partyName: party, partyAdults: 2 });
    const second = await makeGuest({ firstName: "Bina", partyName: party.toUpperCase(), partyAdults: 2 });
    const other = await makeGuest({ firstName: "Chitra", partyName: `Someone else ${uid()}` });

    await loginViaApi(page, first.lastName, first.last4);
    await page.goto("/");
    const banner = page.getByTestId("arrival-banner");
    await expect(banner).toBeVisible();
    await banner.getByRole("link", { name: "Add flight details" }).click();
    await expect(page).toHaveURL(/\/travel#arrival$/);

    const card = page.getByTestId("arrival-details");
    const form = card.getByRole("form", { name: "Arrival details" });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(/^Flight number/).fill("ek 544");
    await form.getByLabel(/^Arrival date/).fill("2026-12-08");
    await form.getByLabel(/^Landing time/).fill("03:35");
    // Who is this for: Anil and Bina (no answer yet) are both ticked.
    const who = form.getByTestId("arrival-who-for");
    await expect(who).toContainText("Who is this for?");
    await expect(who.getByRole("checkbox", { name: /^You/ })).toBeChecked();
    await expect(who.getByRole("checkbox", { name: new RegExp(`^Bina ${second.lastName}`) })).toBeChecked();
    await form.getByRole("button", { name: "Save arrival details" }).click();
    await expect(card.getByRole("status")).toHaveText("Thank you! Your arrival details are saved.");
    await expect(card.getByTestId("arrival-summary-flight")).toHaveText("EK 544 · Tue, Dec 8, 3:35 AM IST");

    // Saved details come back after a reload (the static page loads them from the API) — as the summary.
    await page.reload();
    await expect(page.getByTestId("arrival-summary")).toHaveAttribute("data-hydrated", "true");
    await expect(page.getByTestId("arrival-summary-flight")).toHaveText("EK 544 · Tue, Dec 8, 3:35 AM IST");
    await page.getByTestId("arrival-summary").getByRole("button", { name: "Edit" }).click();
    await expect(page.getByLabel(/^Flight number/)).toHaveValue("EK 544");
    await expect(page.getByLabel(/^Landing time/)).toHaveValue("03:35");

    await page.goto("/");
    await expect(page.getByText(`Vanakkam, ${first.firstName}`)).toBeVisible();
    await expect(page.getByTestId("arrival-banner")).toHaveCount(0);

    // Bina: no banner; /travel says who added her arrival, and she can change hers.
    const ctx2 = await browser.newContext({ baseURL });
    const p2 = await ctx2.newPage();
    await loginViaApi(p2, second.lastName, second.last4);
    await p2.goto("/");
    await expect(p2.getByText(`Vanakkam, ${second.firstName}`)).toBeVisible();
    await expect(p2.getByTestId("arrival-banner")).toHaveCount(0);
    await p2.goto("/travel");
    await expect(p2.getByTestId("arrival-party-done")).toContainText(`Anil ${first.lastName} added your arrival: EK 544 · Tue, Dec 8, 3:35 AM IST`);
    await expect(p2.getByTestId("arrival-summary").getByRole("button", { name: "Change mine" })).toBeVisible();
    await ctx2.close();

    // A guest from a different party still sees the banner.
    const ctx3 = await browser.newContext({ baseURL });
    const p3 = await ctx3.newPage();
    await loginViaApi(p3, other.lastName, other.last4);
    await p3.goto("/");
    await expect(p3.getByTestId("arrival-banner")).toBeVisible();
    await ctx3.close();
  });

  test("the arrival banner is the first thing on the home page: Important, above the hero, both actions visible", async ({ page, makeGuest }) => {
    const g = await makeGuest({ partyName: `Top banner ${uid()}` });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    const banner = page.getByRole("region", { name: "Important When do you land?" });
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("data-testid", "arrival-banner");
    await expect(banner).toContainText("Important");
    // First content element in <main>, above the hero.
    expect(await page.locator("main#main > *").first().getAttribute("data-testid")).toBe("arrival-banner");
    const bannerBox = (await banner.boundingBox())!;
    const heroBox = (await page.locator("#hero-title").boundingBox())!;
    expect(bannerBox.y + bannerBox.height).toBeLessThanOrEqual(heroBox.y);
    // Visible without scrolling.
    const viewport = page.viewportSize()!;
    expect(bannerBox.y).toBeLessThan(viewport.height);

    // Both actions visible, tappable (≥ 44px), inside the viewport; side by side when there's room, stacked on phones.
    const add = banner.getByRole("link", { name: "Add flight details" });
    const own = banner.getByRole("button", { name: "We'll get there ourselves" });
    await expect(add).toBeVisible();
    await expect(own).toBeVisible();
    await expect(add).toHaveAttribute("href", "/travel#arrival");
    const a = (await add.boundingBox())!;
    const o = (await own.boundingBox())!;
    for (const b of [a, o]) {
      expect(b.height).toBeGreaterThanOrEqual(44);
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(viewport.width);
    }
    if (viewport.width >= 640) expect(Math.abs(a.y - o.y)).toBeLessThan(2);
    else expect(o.y).toBeGreaterThanOrEqual(a.y + a.height);
    // No horizontal overflow (390px iPhone / 412px Pixel / desktop).
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // Keyboard reachable.
    await add.focus();
    await expect(add).toBeFocused();
  });

  test("the arrival form validates before saving", async ({ page, makeGuest }) => {
    const g = await makeGuest();
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/travel");
    const form = page.getByTestId("arrival-details").getByRole("form", { name: "Arrival details" });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(/^Flight number/).fill("Emirates");
    await form.getByRole("button", { name: "Save arrival details" }).click();
    await expect(form).toContainText("Please enter a flight number like EK 544.");
    await expect(form).toContainText("Please enter your arrival date.");
    await page.goto("/");
    await expect(page.getByTestId("arrival-banner")).toBeVisible();
  });

  test("admins see each guest's arrival in Admin → Guests", async ({ page, browser, baseURL, makeGuest }) => {
    const party = `The Iyer family ${uid()}`;
    const filler = await makeGuest({ firstName: "Deepa", partyName: party });
    await makeGuest({ firstName: "Esha", partyName: party, lastName: filler.lastName + "x" });
    const gctx = await browser.newContext({ baseURL });
    const res = await gctx.request.post("/api/auth/login", { data: { lastName: filler.lastName, phoneLast4: filler.last4 } });
    expect(res.status()).toBe(200);
    // Deepa adds it for herself and everyone in her party without an answer (Esha).
    const put = await gctx.request.put("/api/me/arrival", { data: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z", applyTo: "unanswered" } });
    expect(put.status()).toBe(200);
    await gctx.close();

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByPlaceholder("Search guests").fill(filler.lastName);
    const rows = page.getByRole("listitem").filter({ has: page.getByTestId("guest-arrival") });
    await expect(rows).toHaveCount(2);
    const deepa = rows.filter({ hasText: `Deepa ${filler.lastName}` }).filter({ hasNotText: "entered by" });
    const esha = rows.filter({ hasText: "Esha" });
    await expect(deepa.getByTestId("guest-arrival")).toHaveText("Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST");
    await expect(esha.getByTestId("guest-arrival")).toHaveText(`Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST (entered by Deepa ${filler.lastName})`);
    await expect(deepa).toContainText(`Party: ${party}`);
  });
});
