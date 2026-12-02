import type { Page } from "@playwright/test";
import { expect, loginViaApi, test, toUpsertGuests, trackErrors } from "./support/fixtures";
import fs from "node:fs";
import path from "node:path";

const ui = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content/ui.json"), "utf8")) as typeof import("../content/ui.json");

/**
 * /transport stays pre-built; guests staying at the resort get a line at the top from the UI-only `ms_stay` cookie
 * (set at login, re-synced by the home page; src/lib/stay.ts). Seeded schedule: the Reception is off-property and
 * open to everyone, so a seeded on-property guest is "resort-away" (line + shuttles + coordinator); "resort" (all
 * events at the resort → line, coordinator below, no shuttle table) is shown via the cookie itself.
 */
const note = (page: Page, variant: "all" | "away") =>
  page.locator(`[data-testid="stay-note"][data-variant="${variant}"]`);

async function noOverflow(page: Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth, `overflows (${scrollWidth} > ${clientWidth})`).toBeLessThanOrEqual(clientWidth);
}

test.describe("transport page: staying at the resort or not", () => {
  test("off-property guest sees the page as before: shuttles + coordinator, no resort line", async ({ page, makeGuest }) => {
    const errors = trackErrors(page);
    const g = await makeGuest({ stayingOnProperty: false, hotelName: "Placeholder Nearby Hotel" });
    await loginViaApi(page, g.lastName, g.last4);
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === "ms_stay")).toBeUndefined();

    await page.goto("/transport");
    await expect(page.getByRole("heading", { name: "Shuttles" })).toBeVisible();
    await expect(page.getByTestId("transport-shuttles")).toBeVisible();
    const coordinator = page.getByTestId("transport-info");
    await expect(coordinator).toContainText("Transport coordinator");
    await expect(coordinator.getByRole("link", { name: /^Call / })).toHaveAttribute("href", /^tel:/);
    await expect(coordinator.getByRole("link", { name: /^WhatsApp / })).toHaveAttribute("href", /^https:\/\/wa\.me\//);
    await expect(note(page, "all")).toBeHidden();
    await expect(note(page, "away")).toBeHidden();
    await expect(page.getByTestId("stay-note")).toHaveCount(2); // in the (static) HTML, both hidden
    expect(errors).toEqual([]);
  });

  test("on-property guest with an off-property event (seeded Reception): resort line at the top, shuttles + coordinator kept", async ({ page }) => {
    const errors = trackErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await loginViaApi(page, "Guest");
    expect((await page.context().cookies()).find((c) => c.name === "ms_stay")?.value).toBe("resort-away");

    await page.goto("/transport");
    const away = note(page, "away");
    await expect(away).toBeVisible();
    await expect(away).toContainText(ui.transportStay.away);
    await expect(note(page, "all")).toBeHidden();
    // The line is the first thing in the page body, above the shuttle table.
    const [noteTop, shuttlesTop] = await Promise.all([
      away.evaluate((el) => el.getBoundingClientRect().top),
      page.getByTestId("transport-shuttles").evaluate((el) => el.getBoundingClientRect().top),
    ]);
    expect(noteTop).toBeLessThan(shuttlesTop);
    await expect(page.getByTestId("transport-shuttles")).toBeVisible();
    await expect(page.getByTestId("transport-info")).toBeVisible();
    await noOverflow(page);

    // Still the pre-built page (the variant is applied in the browser).
    const res = await page.request.get("/transport");
    expect(res.headers()["x-nextjs-prerender"]).toBeTruthy();
    expect(await res.text()).not.toContain("data-stay=");
    expect(errors).toEqual([]);
  });

  test("all events at the resort: 'all the events are right here', no shuttle table, coordinator below; home re-syncs the hint", async ({ page, context, baseURL }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginViaApi(page, "Guest");
    await context.addCookies([{ name: "ms_stay", value: "resort", url: baseURL! }]);
    await page.goto("/transport");
    const all = note(page, "all");
    await expect(all).toBeVisible();
    await expect(all).toContainText(ui.transportStay.all);
    await expect(all).toContainText(ui.transportStay.allMore);
    await expect(note(page, "away")).toBeHidden();
    await expect(page.getByTestId("transport-shuttles")).toBeHidden();
    await expect(page.getByTestId("transport-info")).toBeVisible(); // the coordinator stays as a fallback
    await noOverflow(page);

    // The home page puts the server's answer back (the seeded Reception is off-property)…
    await page.goto("/");
    await expect.poll(async () => (await context.cookies()).find((c) => c.name === "ms_stay")?.value).toBe("resort-away");
    // …and client-side navigation (no pre-paint script) shows the right variant too.
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /^Transport/ }).click();
    await expect(page).toHaveURL(/\/transport$/);
    await expect(note(page, "away")).toBeVisible();
    await expect(note(page, "all")).toBeHidden();
    await expect(page.getByTestId("transport-shuttles")).toBeVisible();
  });

  test("an admin moving a guest to the resort shows up after their next home visit", async ({ page, makeGuest, admin }) => {
    const g = await makeGuest({ stayingOnProperty: false, hotelName: "Placeholder Nearby Hotel" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/transport");
    await expect(note(page, "away")).toBeHidden();

    const r = await admin.post("/api/admin/guests/upsert", {
      data: { guests: toUpsertGuests([{ ...g, stayingOnProperty: true, hotelName: "Fortune Beach Resort, ECR Chennai" }]) },
    });
    expect(r.ok()).toBe(true);
    await page.goto("/");
    await expect.poll(async () => (await page.context().cookies()).find((c) => c.name === "ms_stay")?.value).toBe("resort-away");
    await page.goto("/transport");
    await expect(note(page, "away")).toBeVisible();
  });
});
