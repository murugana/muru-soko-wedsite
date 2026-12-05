import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { expect, loginViaApi, test, uid } from "./support/fixtures";

/** Menu pages straight from content/pages (title, summary, first heading / first sentence of the body). */
const PAGES = fs
  .readdirSync(path.join(process.cwd(), "content/pages"))
  .filter((f) => f.endsWith(".md"))
  .map((f) => {
    const { data, content } = matter(fs.readFileSync(path.join(process.cwd(), "content/pages", f), "utf8"));
    const heading = content.match(/^##\s+(.+)$/m)?.[1]?.trim();
    return { slug: f.replace(/\.md$/, ""), title: String(data.title), summary: String(data.summary ?? ""), order: Number(data.order ?? 99), heading };
  })
  .sort((a, b) => a.order - b.order);

test.describe("menu", () => {
  test("opens with the button, closes with the close button and with Escape", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    const button = page.getByTestId("menu-button");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await button.click();
    const panel = page.getByTestId("menu-panel");
    await expect(panel).toBeVisible();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await panel.getByRole("button", { name: "Close menu" }).click();
    await expect(panel).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });

  test("lists the content pages in order, then Help; no Admin link for guests", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    const links = page.getByTestId("menu-panel").getByRole("navigation").getByRole("link");
    const labels = (await links.allInnerTexts()).map((t) => t.split("\n")[0].trim());
    expect(labels).toEqual(["Schedule", ...PAGES.map((p) => p.title), "Help", "Notifications"]);
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: "Admin" })).toHaveCount(0);
    // Guests never get the admin "View as guest" panel, and its API refuses them.
    await expect(page.getByTestId("admin-view-as")).toHaveCount(0);
    expect((await page.request.get("/api/admin/view-as")).status()).toBe(403);
  });

  test("admins get an Admin link that opens /admin", async ({ page }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: "Admin" }).click();
    await expect(page).toHaveURL(/\/admin$/);
    await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
  });

  for (const p of PAGES) {
    test(`menu → ${p.title} renders content/pages/${p.slug}.md`, async ({ page, makeGuest }) => {
      if (p.slug === "transport") {
        // Guests staying at the resort (like the seeded Guest) don't get the markdown (partner-hotel shuttles).
        const g = await makeGuest({ stayingOnProperty: false, hotelName: "Placeholder Nearby Hotel" });
        await loginViaApi(page, g.lastName, g.last4);
      } else {
        await loginViaApi(page, "Guest");
      }
      await page.goto("/");
      await page.getByTestId("menu-button").click();
      await page.getByTestId("menu-panel").getByRole("link", { name: new RegExp(`^${p.title}`) }).click();
      await expect(page).toHaveURL(new RegExp(`/${p.slug}$`));
      await expect(page.getByTestId("menu-panel")).toHaveCount(0); // closes on navigation
      await expect(page.getByRole("heading", { level: 1, name: p.title })).toBeVisible();
      if (p.summary) await expect(page.getByText(p.summary, { exact: true }).first()).toBeVisible();
      if (p.heading) await expect(page.getByRole("heading", { level: 2, name: p.heading }).first()).toBeVisible();
      await expect(page).toHaveTitle(new RegExp(p.title.replace(/[&]/g, ".")));
    });
  }

  test("transport page shows the coordinator card; gifts says the donation link is coming (no dead link)", async ({ page, makeGuest }) => {
    const g = await makeGuest({ stayingOnProperty: false, hotelName: "Placeholder Nearby Hotel" }); // sees the shuttle table
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/transport");
    await expect(page.getByTestId("transport-info")).toContainText("Transport coordinator");
    await expect(page.locator("table").first()).toBeVisible(); // GFM table
    await page.goto("/gifts");
    await expect(page.getByTestId("donation-pending")).toHaveText("The donation link will be added here shortly.");
    await expect(page.getByRole("link", { name: /Donate/ })).toHaveCount(0);
  });

  test("Notifications link opens the inbox", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/travel");
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: "Notifications" }).click();
    await expect(page).toHaveURL(/\/notifications$/);
    await expect(page.getByRole("region", { name: "Inbox" })).toBeVisible();
  });

  test("accommodation shows this guest's own hotel, room, who shares it and dates", async ({ page, admin, makeGuest }) => {
    const label = `M${uid()}`.slice(0, 20);
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, roomNumber: "214" }] } })).status()).toBe(200);
    const mate = await makeGuest({ firstName: "Sample", partyName: `Roommates ${uid()}`, room: label });
    const g = await makeGuest({
      hotelName: "Fortune Beach Resort, ECR Chennai",
      stayingOnProperty: true,
      room: label,
      checkIn: "2026-12-08",
      checkOut: "2026-12-11",
      notes: "Sea-view room",
    });
    await loginViaApi(page, g.lastName.toUpperCase(), g.last4);
    await page.goto("/accommodation");
    const d = page.getByTestId("accommodation-details");
    await expect(d.getByRole("heading", { name: "Fortune Beach Resort, ECR Chennai" })).toBeVisible();
    await expect(d).toContainText("214");
    await expect(d).toContainText(`Sample ${mate.lastName}`);
    await expect(d).toContainText("Tuesday, December 8");
    await expect(d).toContainText("Friday, December 11");
    await expect(d).toContainText("Sea-view room");
    await expect(d).toContainText("At the wedding resort");
  });

  test("accommodation for an off-property guest mentions shuttles", async ({ page, admin, makeGuest }) => {
    const label = `N${uid()}`.slice(0, 20);
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label, hotelName: "Nearby Inn", roomNumber: "509" }] } })).status()).toBe(200);
    const g = await makeGuest({ hotelName: "Nearby Inn", stayingOnProperty: false, room: label });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const d = page.getByTestId("accommodation-details");
    await expect(d.getByRole("heading", { name: "Nearby Inn" })).toBeVisible();
    await expect(d).toContainText("509");
    await expect(d).toContainText("Shuttles will take you");
  });
});

test.describe("menu on a slow connection", () => {
  // The service worker would handle the page's fetches itself, and in WebKit those bypass Playwright's
  // network interception — so the simulated delay would silently never apply. Block it for these tests.
  test.use({ serviceWorkers: "block" });
  test("one tap is enough on a per-request page: the menu stays open with a pending marker until it arrives, then closes", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    await expect(page.getByText("Vanakkam, Test")).toBeVisible();

    // Simulate production latency: delay every client-side navigation (RSC) request by 2.5s.
    let delayed = 0;
    await page.route("**/*", async (route) => {
      const h = route.request().headers();
      if (h["rsc"] === "1" && !h["next-router-prefetch"]) {
        delayed++;
        await new Promise((r) => setTimeout(r, 2500));
      }
      await route.continue();
    });

    await page.getByTestId("menu-button").click();
    const panel = page.getByTestId("menu-panel");
    // Notifications is rendered per request (personal inbox), so it needs the (slow) server round trip.
    const link = panel.getByRole("link", { name: /^Notifications/ });
    await link.click();

    // Immediate feedback: still open, tapped item pending, no second tap needed.
    await expect(link.locator("[data-pending=true]")).toBeVisible({ timeout: 1000 });
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    // Then the page arrives and the menu closes by itself.
    await expect(page).toHaveURL(/\/notifications$/, { timeout: 10_000 });
    await expect(panel).toHaveCount(0);
    expect(delayed).toBeGreaterThan(0);
  });

  test("pre-built pages open instantly even on a slow connection (pre-loaded when the menu opens)", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    await expect(page.getByText("Vanakkam, Test")).toBeVisible();
    await page.route("**/*", async (route) => {
      const h = route.request().headers();
      if (h["rsc"] === "1" && !h["next-router-prefetch"]) await new Promise((r) => setTimeout(r, 2500));
      await route.continue();
    });
    await page.getByTestId("menu-button").click();
    const panel = page.getByTestId("menu-panel");
    // Give the menu's links a moment to pre-load (they're static, so this comes from the CDN).
    await page.waitForLoadState("networkidle");
    await panel.getByRole("link", { name: /^Getting There/ }).click();
    // Well under the 2.5s artificial delay: no server round trip was needed.
    await expect(page).toHaveURL(/\/travel$/, { timeout: 1500 });
    await expect(page.getByRole("heading", { level: 1, name: "Getting There" })).toBeVisible({ timeout: 1500 });
  });

  test("tapping the page you're already on just closes the menu", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/travel");
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /^Getting There/ }).click();
    await expect(page.getByTestId("menu-panel")).toHaveCount(0);
    await expect(page).toHaveURL(/\/travel$/);
  });
});
