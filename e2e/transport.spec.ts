import type { Page } from "@playwright/test";
import { expect, loginViaApi, test, toUpsertGuests, trackErrors } from "./support/fixtures";
import fs from "node:fs";
import path from "node:path";

const ui = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content/ui.json"), "utf8")) as typeof import("../content/ui.json");

/**
 * Transport is the `#transport` section of the Getting There page (/travel; /transport redirects there), which stays
 * pre-built; guests staying at the resort are recognised by the UI-only `ms_stay` cookie (set at
 * login, re-synced by the home page; src/lib/stay.ts). Resort guests never see anything about partner hotels; they get
 * the resort line, (resort-away) how to reach events elsewhere, "Back to the airport" and the coordinator. Off-property
 * guests see the partner-hotel shuttles, plus the airport section and the coordinator. Seeded schedule: the Reception
 * is off-property and open to everyone, so a seeded on-property guest is "resort-away"; "resort" is set via the cookie.
 */
const note = (page: Page, variant: "all" | "away") => page.locator(`[data-testid="stay-note"][data-variant="${variant}"]`);

async function noOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `overflows (${scrollWidth} > ${clientWidth})`).toBeLessThanOrEqual(clientWidth);
}

/** Resort guest: no partner-hotel text anywhere visible; airport section + coordinator shown. */
async function expectResortTransport(page: Page) {
  await expect(page.getByTestId("transport-shuttles")).toBeHidden();
  expect(await page.locator("body").innerText()).not.toMatch(/partner hotel/i);
  await expect(page.getByText(/partner hotel/i).filter({ visible: true })).toHaveCount(0);
  const airport = page.getByTestId("transport-airport");
  await expect(airport.getByRole("heading", { name: ui.transportAirport.title })).toBeVisible();
  await expect(airport).toContainText(ui.transportAirport.body);
  const coordinator = page.getByTestId("transport-info");
  await expect(coordinator).toBeVisible();
  await expect(coordinator.getByTestId("coordinator-pending")).toContainText("filled in later");
  await expect(coordinator.locator('a[href^="tel:"], a[href*="wa.me"]')).toHaveCount(0);
}

test.describe("transport section of Getting There: staying at the resort or not", () => {
  test("/transport (old links, notifications) lands on the transport section of /travel; not in the menu", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/transport");
    await expect(page).toHaveURL(/\/travel#transport$/);
    await expect(page.getByRole("heading", { level: 1, name: "Getting There" })).toBeVisible();
    await expect(page.getByTestId("transport-section")).toBeInViewport();
    // The arrival card is the first thing on the page.
    const tops = await Promise.all(
      [page.getByTestId("arrival-details"), page.getByTestId("travel-info"), page.getByTestId("transport-section")].map((l) =>
        l.evaluate((el) => el.getBoundingClientRect().top + window.scrollY),
      ),
    );
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: /^Transport/ })).toHaveCount(0);
  });

  test("off-property guest: partner-hotel shuttles, Back to the airport and the coordinator; no resort line", async ({ page, makeGuest }) => {
    const errors = trackErrors(page);
    const g = await makeGuest({ stayingOnProperty: false, hotelName: "Placeholder Nearby Hotel" });
    await loginViaApi(page, g.lastName, g.last4);
    expect((await page.context().cookies()).find((c) => c.name === "ms_stay")).toBeUndefined();

    await page.goto("/travel");
    await expect(page.getByRole("heading", { name: "Shuttles" })).toBeVisible();
    await expect(page.getByTestId("transport-shuttles")).toBeVisible();
    await expect(page.getByTestId("transport-shuttles")).toContainText(/Partner hotel/);
    const airport = page.getByTestId("transport-airport");
    await expect(airport.getByRole("heading", { name: ui.transportAirport.title })).toBeVisible();
    const coordinator = page.getByTestId("transport-info");
    await expect(coordinator).toContainText("Transport coordinator");
    await expect(coordinator.getByTestId("coordinator-pending")).toContainText("filled in later");
    await expect(coordinator.locator('a[href^="tel:"], a[href*="wa.me"]')).toHaveCount(0);
    await expect(note(page, "all")).toBeHidden();
    await expect(note(page, "away")).toBeHidden();
    await expect(page.getByTestId("stay-away-events")).toBeHidden();
    await expect(page.getByTestId("stay-note")).toHaveCount(2); // in the (static) HTML, both hidden
    expect(errors).toEqual([]);
  });

  test("on-property guest with an off-property event (seeded Reception): resort line, events away, airport, coordinator; no partner hotels", async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginViaApi(page, "Guest");
    expect((await page.context().cookies()).find((c) => c.name === "ms_stay")?.value).toBe("resort-away");

    await page.goto("/travel");
    const away = note(page, "away");
    await expect(away).toBeVisible();
    await expect(away).toContainText(ui.transportStay.away);
    await expect(note(page, "all")).toBeHidden();
    const events = page.getByTestId("stay-away-events");
    await expect(events.getByRole("heading", { name: ui.transportStay.awayTitle })).toBeVisible();
    await expect(events).toContainText(ui.transportStay.awayBody);
    await expectResortTransport(page);
    // Order: resort line, events away, airport, coordinator.
    const tops = await Promise.all(
      [away, events, page.getByTestId("transport-airport"), page.getByTestId("transport-info")].map((l) => l.evaluate((el) => el.getBoundingClientRect().top)),
    );
    expect([...tops].sort((a, b) => a - b)).toEqual(tops);
    await noOverflow(page);

    // Still the pre-built page (the variant is applied in the browser).
    const res = await page.request.get("/travel");
    expect(res.headers()["x-nextjs-prerender"]).toBeTruthy();
    expect(await res.text()).not.toContain("data-stay=");
    expect(errors).toEqual([]);
  });

  test("all events at the resort: 'all the events are right here', airport + coordinator, no partner hotels; home re-syncs the hint", async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginViaApi(page, "Guest");
    await context.addCookies([{ name: "ms_stay", value: "resort", url: baseURL! }]);
    await page.goto("/travel");
    const all = note(page, "all");
    await expect(all).toBeVisible();
    await expect(all).toContainText(ui.transportStay.all);
    await expect(all).toContainText(ui.transportStay.allMore);
    await expect(note(page, "away")).toBeHidden();
    await expect(page.getByTestId("stay-away-events")).toBeHidden();
    await expectResortTransport(page);
    await noOverflow(page);

    // The home page puts the server's answer back (the seeded Reception is off-property)…
    await page.goto("/");
    await expect.poll(async () => (await context.cookies()).find((c) => c.name === "ms_stay")?.value).toBe("resort-away");
    // …and client-side navigation (no pre-paint script) shows the right variant too.
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /^Getting There/ }).click();
    await expect(page).toHaveURL(/\/travel$/);
    await expect(note(page, "away")).toBeVisible();
    await expect(note(page, "all")).toBeHidden();
    await expect(page.getByTestId("stay-away-events")).toBeVisible();
    await expectResortTransport(page);
  });

  test("an admin moving a guest to the resort shows up after their next home visit", async ({ page, makeGuest, admin }) => {
    const g = await makeGuest({ stayingOnProperty: false, hotelName: "Placeholder Nearby Hotel" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/travel");
    await expect(note(page, "away")).toBeHidden();
    await expect(page.getByTestId("transport-shuttles")).toBeVisible();

    const r = await admin.post("/api/admin/guests/upsert", {
      data: { guests: toUpsertGuests([{ ...g, stayingOnProperty: true, hotelName: "Fortune Beach Resort, ECR Chennai" }]) },
    });
    expect(r.ok()).toBe(true);
    await page.goto("/");
    await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "ms_stay")?.value).toBe("resort-away");
    await page.goto("/travel");
    await expect(note(page, "away")).toBeVisible();
    await expectResortTransport(page);
  });

  test("event cards: the Mehendi's own note (no ride promise, no 'Shuttle details'); the Reception's note unchanged", async ({ page, makeGuest }) => {
    const g = await makeGuest({ firstName: "Mina", invitations: ["mehendi", "reception"] }); // staying at the resort
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    const mehendi = page.locator("#event-mehendi").getByTestId("transport-info");
    await expect(mehendi).toBeVisible();
    await expect(mehendi).toHaveAttribute("data-variant", "contact");
    await expect(mehendi).toContainText(ui.transportNoteByEvent.mehendi);
    await expect(mehendi).not.toContainText(ui.transportQuestions); // hidden until the coordinator's details are filled in
    await expect(mehendi).not.toContainText(ui.transportNote);
    await expect(mehendi).not.toContainText(/coordinator/i);
    await expect(mehendi.getByRole("link", { name: "Shuttle details" })).toHaveCount(0);
    await expect(mehendi.getByTestId("coordinator-pending")).toHaveCount(0); // no "details will be filled in later"
    await expect(mehendi.locator('a[href^="tel:"], a[href*="wa.me"]')).toHaveCount(0);

    const reception = page.locator("#event-reception").getByTestId("transport-info");
    await expect(reception).toHaveAttribute("data-variant", "coordinator");
    await expect(reception).toContainText(ui.transportNote);
    await expect(reception.getByTestId("coordinator-pending")).toContainText("coordinator's contact details will be filled in later");
    await expect(reception.getByRole("link", { name: "Shuttle details" })).toHaveAttribute("href", "/travel#transport");
  });
});
