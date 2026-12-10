import { E2E_GUEST_INVITATIONS, expect, loginViaApi, test, type GuestSpec } from "./support/fixtures";

/**
 * Seeded schedule (content/seed/events.json) for the shared `Guest` account, by IST day. In e2e it is invited to
 * "marriage" + "reception" + "resort-events" (E2E_GUEST_INVITATIONS): the mixer, the games, the wedding, the lunch and the reception.
 * The Mehendi (Dec 8, 4 PM, at the family home) is for the `mehendi` invitation only.
 */
const SEED_DAYS: Record<string, string[]> = {
  "2026-12-09": ["beach-games", "welcome-mixer"],
  "2026-12-10": ["muhurtham", "wedding-lunch", "reception"],
};
const ALL_SLUGS = Object.values(SEED_DAYS).flat();
const WEDDING_DATES = "December 9 – 10, 2026"; // content/site.json dates.display
const MEHENDI_DATES = "December 8 – 10, 2026";

test.describe("home", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaApi(page, "Guest");
  });

  test("the shared photo album is linked at the bottom of the page, after the photos", async ({ page }) => {
    await page.goto("/");
    const album = page.getByTestId("shared-album");
    await expect(album).toHaveText("Share your photos with us — add them to our shared album");
    await expect(album).toHaveAttribute("href", "https://photos.app.goo.gl/K8SpGi27TouY3QD77");
    await expect(album).toHaveAttribute("target", "_blank");
    // Last thing in the page's content, below the story photos.
    const below = await page.evaluate(() => {
      const a = document.querySelector('[data-testid="shared-album"]')!.getBoundingClientRect();
      const story = document.getElementById("story-title")!.getBoundingClientRect();
      return a.top > story.top;
    });
    expect(below).toBe(true);
  });

  test("Dec 9 13:30 IST: Games & Activities are up next, with a countdown", async ({ page, setNow }) => {
    await setNow("2026-12-09T13:30:00+05:30");
    await page.goto("/");
    const featured = page.getByTestId("featured-event");
    await expect(featured).toHaveAttribute("data-event-slug", "beach-games");
    await expect(featured).toContainText("3:00 PM IST");
    await expect(featured).toContainText("Seattle 1:30 AM Wed");
    const cd = featured.getByTestId("countdown");
    await expect(cd).toHaveAttribute("data-state", "counting");
    await expect(cd.locator('[data-unit="days"]')).toHaveText("0");
    await expect(cd.locator('[data-unit="hours"]')).toHaveText("01");
    await expect(cd.locator('[data-unit="minutes"]')).toHaveText("30");
  });

  test("Dec 9 18:30 IST: after the games, the Welcome Mixer is up next", async ({ page, setNow }) => {
    await setNow("2026-12-09T18:30:00+05:30");
    await page.goto("/");
    const featured = page.getByTestId("featured-event");
    await expect(featured).toHaveAttribute("data-event-slug", "welcome-mixer");
    await expect(featured.getByTestId("countdown").locator('[data-unit="minutes"]')).toHaveText("30");
  });

  test("Dec 10 05:00 IST: Muhurtham is featured", async ({ page, setNow }) => {
    await setNow("2026-12-10T05:00:00+05:30");
    await page.goto("/");
    const featured = page.getByTestId("featured-event");
    await expect(featured).toHaveAttribute("data-event-slug", "muhurtham");
    const cd = featured.getByTestId("countdown");
    await expect(cd).toHaveAttribute("data-state", "counting");
    await expect(cd.locator('[data-unit="hours"]')).toHaveText("02");
    await expect(cd.locator('[data-unit="minutes"]')).toHaveText("30");
  });

  test("today (Dec 1): the first event, Games & Activities (Dec 9), is featured with a multi-day countdown", async ({ page, setNow }) => {
    await setNow("2026-12-01T12:00:00+05:30");
    await page.goto("/");
    const featured = page.getByTestId("featured-event");
    await expect(featured).toHaveAttribute("data-event-slug", "beach-games");
    await expect(featured.locator('[data-unit="days"]')).toHaveText("8");
    await expect(featured.locator('[data-unit="hours"]')).toHaveText("03");
  });

  test("during an event the featured card says Happening now", async ({ page, setNow }) => {
    await setNow("2026-12-10T08:00:00+05:30");
    await page.goto("/");
    const featured = page.getByTestId("featured-event");
    await expect(featured).toHaveAttribute("data-event-slug", "muhurtham");
    const cd = featured.getByTestId("countdown");
    await expect(cd).toHaveAttribute("data-state", "live");
    await expect(cd).toContainText("Happening now");
    // Earlier events are dimmed as past.
    await expect(page.locator("#event-beach-games")).toHaveClass(/opacity-70/);
    await expect(page.locator("#event-reception")).not.toHaveClass(/opacity-70/);
  });

  test("the countdown ticks over into Happening now when the event starts", async ({ page, context, baseURL }) => {
    const iso = "2026-12-10T07:29:57+05:30";
    await context.addCookies([{ name: "ms_test_now", value: encodeURIComponent(iso), url: baseURL! }]);
    await page.clock.install({ time: new Date(Date.parse(iso) - 10_000) });
    await page.clock.pauseAt(new Date(iso)); // time only moves when the test says so
    await page.goto("/");
    const cd = page.getByTestId("featured-event").getByTestId("countdown");
    await expect(page.getByTestId("featured-event")).toHaveAttribute("data-event-slug", "muhurtham");
    await expect(cd).toHaveAttribute("data-state", "counting");
    await expect(cd.locator('[data-unit="seconds"]')).toHaveText("03");
    await page.clock.runFor(1000);
    await expect(cd.locator('[data-unit="seconds"]')).toHaveText("02");
    await page.clock.runFor(3000);
    await expect(cd).toHaveAttribute("data-state", "live");
    await expect(cd).toContainText("Happening now");
  });

  test("arrival banner: on top of the page while missing, absent (hero first) once the guest has given a flight", async ({ page, makeGuest }) => {
    const missing = await makeGuest({ firstName: "Mina" });
    await loginViaApi(page, missing.lastName, missing.last4);
    await page.goto("/");
    const first = page.locator("main#main > *").first();
    await expect(first).toHaveAttribute("data-testid", "arrival-banner");
    await expect(first.getByRole("link", { name: "Add flight details" })).toBeVisible();
    await expect(first.getByRole("button", { name: "We'll get there ourselves" })).toBeVisible();

    const flown = await makeGuest({ firstName: "Farid", arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" });
    await loginViaApi(page, flown.lastName, flown.last4);
    await page.goto("/");
    await expect(page.getByText(`Vanakkam, ${flown.firstName}`)).toBeVisible();
    await expect(page.getByTestId("arrival-banner")).toHaveCount(0);
    await expect(page.locator("main#main > section").first()).toHaveAttribute("aria-labelledby", "hero-title");
  });

  test("after the last event there is no featured card", async ({ page, setNow }) => {
    await setNow("2026-12-12T12:00:00+05:30");
    await page.goto("/");
    await expect(page.getByTestId("featured-event")).toHaveCount(0);
    await expect(page.getByTestId("event-card")).toHaveCount(ALL_SLUGS.length);
  });

  test("schedule lists every event grouped by IST day, with IST + Seattle times", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("event-card")).toHaveCount(ALL_SLUGS.length);
    for (const [day, slugs] of Object.entries(SEED_DAYS)) {
      const section = page.locator(`section[aria-labelledby="day-${day}"]`);
      await expect(section.getByTestId("event-card")).toHaveCount(slugs.length);
      for (const [i, slug] of slugs.entries()) {
        await expect(section.getByTestId("event-card").nth(i)).toHaveAttribute("data-event-slug", slug);
      }
    }
    await expect(page.locator("#day-2026-12-09")).toContainText("December 9");
    const muhurtham = page.locator("#event-muhurtham");
    await expect(muhurtham).toContainText("7:30");
    await expect(muhurtham).toContainText("IST");
    await expect(muhurtham).toContainText("Seattle 6:00 PM Wed");
    await expect(muhurtham.getByRole("link", { name: /^Add to calendar/ })).toHaveAttribute("href", "/calendar/muhurtham");
  });

  test("the greeting uses only the first word of the first name (no middle name or initial)", async ({ page, makeGuest }) => {
    const g = await makeGuest({ firstName: "Aparna J" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    await expect(page.getByText("Vanakkam, Aparna", { exact: true })).toBeVisible();
    await expect(page.getByText("Vanakkam, Aparna J")).toHaveCount(0);
  });

  test("calendar download works for one event and for all", async ({ page }) => {
    const one = await page.request.get("/calendar/muhurtham");
    expect(one.status()).toBe(200);
    expect(one.headers()["content-type"]).toContain("text/calendar");
    const body = await one.text();
    expect(body).toContain("BEGIN:VEVENT");
    expect(body).toContain("DTSTART:20261210T020000Z");
    const all = await (await page.request.get("/calendar/all")).text();
    expect(all.match(/BEGIN:VEVENT/g)).toHaveLength(ALL_SLUGS.length);
  });

  test("on-property guest: transport info only on the off-property Reception", async ({ page }) => {
    await page.goto("/");
    const withTransport = page.locator('[data-testid="event-card"]:has([data-testid="transport-info"])');
    await expect(withTransport).toHaveCount(1);
    await expect(withTransport).toHaveAttribute("data-event-slug", "reception");
    const info = page.locator("#event-reception").getByTestId("transport-info");
    await expect(info.getByRole("link", { name: "Shuttle details" })).toHaveAttribute("href", "/travel#transport");
    await expect(info.getByTestId("coordinator-pending")).toContainText("reach out through support");
    await expect(info.locator('a[href^="tel:"], a[href*="wa.me"]')).toHaveCount(0);
  });

  test("off-property guest (Offsite/Visitor from the sample guest list) sees transport info on ALL cards", async ({ page, upsertGuests }) => {
    // The Offsite/Visitor row of content/seed/guests.sample.tsv (idempotent upsert).
    await upsertGuests([
      {
        firstName: "Offsite",
        lastName: "Visitor",
        phone: "+10000001111",
        // Same invitations as the shared Guest, so the same five seeded events.
        invitations: E2E_GUEST_INVITATIONS,
        hotelName: "Placeholder Nearby Hotel",
        stayingOnProperty: false,
        notes: "Shuttle pickups from your hotel lobby",
      },
    ]);
    await page.context().clearCookies();
    await loginViaApi(page, "visitor", "1111");
    await page.goto("/");
    await expect(page.getByText("Vanakkam, Offsite")).toBeVisible();
    const cards = page.getByTestId("event-card");
    await expect(cards).toHaveCount(ALL_SLUGS.length);
    for (let i = 0; i < ALL_SLUGS.length; i++) {
      await expect(cards.nth(i).getByTestId("transport-info")).toBeVisible();
    }
    // Events at the resort say so ("it's at Fortune Beach Resort — ask the coordinator"), not "away from the resort".
    const atResort = page.locator('[data-testid="event-card"]:not([data-event-slug="reception"]):not([data-event-slug="mehendi"])').first();
    await expect(atResort.getByTestId("transport-info")).toContainText("This is at Fortune Beach Resort, ECR");
    await expect(atResort.getByTestId("transport-info")).not.toContainText("away from the resort");
  });

  test("story photos lazy-load", async ({ page }) => {
    await page.goto("/");
    const photos = page.locator('section[aria-labelledby="story-title"] img');
    await expect(photos).toHaveCount(3);
    await photos.last().scrollIntoViewIfNeeded();
    for (let i = 0; i < 3; i++) {
      await expect.poll(() => photos.nth(i).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    }
  });
});

test.describe("Mehendi (invitation `mehendi`)", () => {
  test("an invited guest sees the Mehendi first on Dec 8, with transport info, and Dec 8 – 10 everywhere", async ({ page, makeGuest, setNow }) => {
    const g = await makeGuest({ firstName: "Mina", invitations: ["mehendi", ...E2E_GUEST_INVITATIONS] }); // staying at the resort
    await loginViaApi(page, g.lastName, g.last4);
    await setNow("2026-12-01T12:00:00+05:30");
    await page.goto("/");

    // Schedule: the Mehendi is the only event on Dec 8.
    const dec8 = page.locator('section[aria-labelledby="day-2026-12-08"]').getByTestId("event-card");
    await expect(dec8).toHaveCount(1);
    await expect(dec8.nth(0)).toHaveAttribute("data-event-slug", "mehendi");
    await expect(page.getByTestId("event-card")).toHaveCount(ALL_SLUGS.length + 1);
    const card = page.locator("#event-mehendi");
    await expect(card).toContainText("4:00 – 7:00 PM");
    await expect(card).toContainText("Seattle 2:30 AM Tue");
    await expect(card).toContainText("Kalaimagal Nagar");
    await expect(card.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /^https:\/\/maps\.app\.goo\.gl\//);
    // The venue and the map link are on separate lines (not run together).
    const venueBox = (await card.getByText("Muru's family home", { exact: true }).boundingBox())!;
    const mapBox = (await card.getByTestId("event-map-link").boundingBox())!;
    expect(mapBox.y).toBeGreaterThanOrEqual(venueBox.y + venueBox.height - 1);
    // Off-property → transport info even for a guest staying at the resort.
    await expect(card.getByTestId("transport-info")).toBeVisible();
    await expect(card.getByRole("link", { name: /^Add to calendar/ })).toHaveAttribute("href", "/calendar/mehendi");

    // Next event + countdown come from the guest's own events: the Mehendi (wedding) beats the same-day mixer.
    const featured = page.getByTestId("featured-event");
    await expect(featured).toHaveAttribute("data-event-slug", "mehendi");
    await expect(featured.locator('[data-unit="days"]')).toHaveText("7");
    await expect(featured.locator('[data-unit="hours"]')).toHaveText("04");

    // Dates: header, hero and schedule heading.
    await expect(page.getByTestId("site-dates")).toHaveText(MEHENDI_DATES);
    await expect(page.locator('section[aria-labelledby="hero-title"]')).toContainText(MEHENDI_DATES);
    await expect(page.locator('section[aria-labelledby="schedule-title"] header')).toContainText(MEHENDI_DATES);

    // Pre-built content pages show the guest's range too (UI-only cookie, applied before first paint).
    await page.goto("/travel");
    await expect(page.getByTestId("site-dates")).toHaveText(MEHENDI_DATES);

    const ics = await page.request.get("/calendar/mehendi");
    expect(ics.status()).toBe(200);
    expect(await ics.text()).toContain("DTSTART:20261208T103000Z");
    expect((await page.request.get("/calendar/all").then((r) => r.text())).match(/BEGIN:VEVENT/g)).toHaveLength(ALL_SLUGS.length + 1);
  });

  test("a guest without the invitation doesn't see it anywhere and keeps the wedding dates", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    await expect(page.getByTestId("event-card")).toHaveCount(ALL_SLUGS.length);
    await expect(page.locator("#event-mehendi")).toHaveCount(0);
    await expect(page.getByText("Mehendi")).toHaveCount(0);
    await expect(page.getByTestId("site-dates")).toHaveText(WEDDING_DATES);
    await expect(page.locator('section[aria-labelledby="hero-title"]')).toContainText(WEDDING_DATES);
    await page.goto("/packing");
    await expect(page.getByTestId("site-dates")).toHaveText(WEDDING_DATES);

    expect((await page.request.get("/calendar/mehendi")).status()).toBe(404);
    expect(await (await page.request.get("/calendar/all")).text()).not.toContain("Mehendi");
    const { events } = await (await page.request.get("/api/events")).json();
    expect(events.map((e: { slug: string }) => e.slug)).not.toContain("mehendi");
  });

  test("admins see the Mehendi", async ({ page }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/");
    await expect(page.locator("#event-mehendi")).toBeVisible();
    // Admins see every event, including ones other tests create (some around "now"); the Mehendi widens the start to
    // December 8 (test events are for the social mixer, which doesn't widen it).
    await expect(page.getByTestId("site-dates")).toHaveText(MEHENDI_DATES);
  });

  test("logging in through the form shows the invited guest's dates straight away", async ({ page, makeGuest }) => {
    const g = await makeGuest({ invitations: ["mehendi"] });
    await page.goto("/login");
    await page.getByLabel("Last name").fill(g.lastName);
    await page.getByLabel("Last 4 digits of your phone").fill(g.last4);
    await expect(page.getByRole("button", { name: "Enter" })).toBeEnabled();
    await page.getByRole("button", { name: "Enter" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator("#event-mehendi")).toBeVisible();
    // Invited to the Mehendi only: not implicitly to everything.
    await expect(page.getByTestId("event-card")).toHaveCount(1);
    await expect(page.getByTestId("site-dates")).toHaveText(MEHENDI_DATES);
  });

  test("when an admin adds or removes the invitation, the guest's schedule and header follow", async ({ page, makeGuest, upsertGuests }) => {
    const g = await makeGuest({ invitations: E2E_GUEST_INVITATIONS });
    const row: GuestSpec = { firstName: g.firstName, lastName: g.lastName, phone: g.phone, invitations: E2E_GUEST_INVITATIONS };
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    await expect(page.getByTestId("site-dates")).toHaveText(WEDDING_DATES);
    await expect(page.locator("#event-mehendi")).toHaveCount(0);

    await upsertGuests([{ ...row, invitations: [...E2E_GUEST_INVITATIONS, "mehendi"] }]);
    await page.reload();
    await expect(page.locator("#event-mehendi")).toBeVisible();
    await expect(page.getByTestId("site-dates")).toHaveText(MEHENDI_DATES);
    await page.goto("/gifts");
    await expect(page.getByTestId("site-dates")).toHaveText(MEHENDI_DATES);

    await upsertGuests([row]);
    await page.goto("/");
    await expect(page.locator("#event-mehendi")).toHaveCount(0);
    await expect(page.getByTestId("site-dates")).toHaveText(WEDDING_DATES);
    expect((await page.request.get("/calendar/mehendi")).status()).toBe(404);
  });
});
