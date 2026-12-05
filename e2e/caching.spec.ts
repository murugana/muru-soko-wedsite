import { expect, loginViaApi, test, toUpsertGuests, uid } from "./support/fixtures";

const STATIC_PAGES = ["/travel", "/packing", "/activities", "/gifts", "/transport"];

test.describe("static content pages + login gate", () => {
  test("content pages are served pre-built; personal pages are rendered per request", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/"); // lets the proxy settle the role cookie before we look at cache headers
    for (const p of STATIC_PAGES) {
      const res = await page.request.get(p);
      expect(res.status(), p).toBe(200);
      expect(res.headers()["x-nextjs-prerender"], `${p} should be pre-built`).toBeTruthy();
    }
    for (const p of ["/", "/accommodation", "/notifications"]) {
      const res = await page.request.get(p);
      expect(res.status(), p).toBe(200);
      expect(res.headers()["x-nextjs-prerender"], `${p} should be per request`).toBeFalsy();
    }
  });

  test("logged-out visitors can't open static pages either", async ({ page }) => {
    for (const p of STATIC_PAGES) {
      await page.goto(p);
      await expect(page, p).toHaveURL(/\/login$/);
    }
  });

  test("a tampered session cookie is rejected on static pages", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "ms_session", value: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4Iiwicm9sZSI6ImFkbWluIn0.forged", url: baseURL! }]);
    await page.goto("/travel");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("the Admin menu link shows on static pages for admins only, and is restored for older sessions", async ({ page, context, baseURL, browser }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/travel");
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: /^Admin/ })).toBeVisible();

    // A session from before this change has no role cookie: the proxy restores it on the next page.
    await context.clearCookies({ name: "ms_role" });
    await page.goto("/packing");
    await page.goto("/gifts");
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: /^Admin/ })).toBeVisible();

    const ctx = await browser.newContext({ baseURL });
    const guestPage = await ctx.newPage();
    await loginViaApi(guestPage, "Guest");
    await guestPage.goto("/travel");
    await guestPage.getByTestId("menu-button").click();
    await expect(guestPage.getByTestId("menu-panel").getByRole("link", { name: /^Getting There/ })).toBeVisible();
    await expect(guestPage.getByTestId("menu-panel").getByRole("link", { name: /^Admin/ })).toHaveCount(0);
    await ctx.close();
  });

  test("cached personal data updates immediately after an admin edit", async ({ page, makeGuest, admin }) => {
    const [a, b] = [`C${uid()}`.slice(0, 20), `D${uid()}`.slice(0, 20)];
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label: a, roomNumber: "101" }, { label: b, roomNumber: "742" }] } })).status()).toBe(200);
    const g = await makeGuest({ room: a, stayingOnProperty: true, hotelName: "Fortune Beach Resort, ECR Chennai" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details")).toContainText("101");
    await page.reload(); // second read is served from the data cache
    await expect(page.getByTestId("accommodation-details")).toContainText("101");

    // Admin changes the room (the upsert procedure updates the same guest).
    const r = await admin.post("/api/admin/guests/upsert", { data: { guests: toUpsertGuests([{ ...g, room: b }]) } });
    expect(r.ok()).toBe(true);
    await page.reload();
    await expect(page.getByTestId("accommodation-details")).toContainText("742");
  });
});
