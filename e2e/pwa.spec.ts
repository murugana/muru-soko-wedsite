import AxeBuilder from "@axe-core/playwright";
import { expect, loginViaApi, test, trackErrors } from "./support/fixtures";

const GUEST_PAGES = ["/", "/travel", "/accommodation", "/packing", "/activities", "/gifts", "/notifications"];

test.describe("PWA basics", () => {
  test("manifest is valid and its icons load", async ({ request, page }) => {
    const res = await request.get("/manifest.webmanifest");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toMatch(/manifest\+json|application\/json/);
    const m = await res.json();
    expect(m.name).toContain("Muru & Soko");
    expect(m.short_name).toBeTruthy();
    expect(m.start_url).toBe("/");
    expect(m.scope).toBe("/");
    expect(m.display).toBe("standalone");
    expect(m.theme_color).toMatch(/^#/);
    const sizes = m.icons.map((i: { sizes: string }) => i.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(m.icons.some((i: { purpose?: string }) => i.purpose === "maskable")).toBe(true);
    for (const icon of m.icons as { src: string; type: string }[]) {
      const r = await request.get(icon.src);
      expect(r.status(), icon.src).toBe(200);
      expect(r.headers()["content-type"]).toBe(icon.type);
    }
    // The page links the manifest, apple-touch-icon and theme colour.
    await page.goto("/login");
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
    const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
    expect((await request.get(apple!)).status()).toBe(200);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute("content", /^#/);
    for (const p of ["/icons/badge-72.png", "/icons/favicon-32.png"]) expect((await request.get(p)).status(), p).toBe(200);
  });

  test("offline page is served", async ({ request }) => {
    const res = await request.get("/offline");
    expect(res.status()).toBe(200);
  });

  test("no console errors on the main pages (guest + admin)", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Enter" })).toBeEnabled();
    await loginViaApi(page, "Admin");
    for (const p of [...GUEST_PAGES, "/admin"]) {
      await page.goto(p);
      await page.waitForLoadState("networkidle");
    }
    expect(errors).toEqual([]);
  });

  for (const width of [390, 412]) {
    test(`no horizontal overflow at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 860 });
      const check = async (label: string) => {
        const { scrollWidth, clientWidth } = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        expect(scrollWidth, `${label} overflows (${scrollWidth} > ${clientWidth})`).toBeLessThanOrEqual(clientWidth);
      };
      await page.goto("/login");
      await check("/login");
      await loginViaApi(page, "Admin");
      for (const p of GUEST_PAGES) {
        await page.goto(p);
        await check(p);
      }
      for (const tab of ["events", "notify", "guests"]) {
        await page.goto(`/admin#${tab}`);
        await page.reload();
        await expect(page.getByRole("tab", { selected: true })).toHaveAttribute("id", `tab-${tab}`);
        await check(`/admin#${tab}`);
      }
      await page.goto("/");
      await page.getByTestId("menu-button").click();
      await expect(page.getByTestId("menu-panel")).toBeVisible();
      await check("menu open");
    });
  }
});

test.describe("accessibility (axe)", () => {
  // Wait for the ~1.1 s entrance animations so colour checks see final opacity.
  const settle = (page: import("@playwright/test").Page) => page.waitForTimeout(1300);
  const scan = (page: import("@playwright/test").Page) => new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  const summary = (v: { id: string; nodes: { target: unknown }[] }[]) => v.map((x) => `${x.id}: ${x.nodes.map((n) => JSON.stringify(n.target)).join(", ")}`);

  test("login page", async ({ page }) => {
    await page.goto("/login");
    await settle(page);
    const r = await scan(page).analyze();
    expect(summary(r.violations)).toEqual([]);
  });

  test("home page", async ({ page, setNow }) => {
    // Before the wedding: once events are over their cards are dimmed (by design), which axe would flag on contrast.
    await setNow("2026-12-01T06:00:00.000Z");
    await loginViaApi(page, "Guest");
    await page.goto("/");
    await settle(page);
    const r = await scan(page).analyze();
    expect(summary(r.violations)).toEqual([]);
  });

  test("treasure hunt page (with the leaderboard)", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/hunt");
    await expect(page.getByTestId("hunt-leaderboard")).toBeVisible();
    await settle(page);
    const r = await scan(page).analyze();
    expect(summary(r.violations)).toEqual([]);
  });

  test("admin page (all tabs)", async ({ page }) => {
    await loginViaApi(page, "Admin");
    for (const tab of ["events", "notify", "guests"]) {
      await page.goto(`/admin#${tab}`);
      await page.reload();
      await settle(page);
      const r = await scan(page).include(`#panel-${tab}`).analyze();
      expect(summary(r.violations), tab).toEqual([]);
    }
  });

  test("every form control on login/admin has an accessible name", async ({ page }) => {
    const unlabelled = async () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("input, select, textarea"))
          .filter((el) => (el as HTMLInputElement).type !== "hidden")
          .filter((el) => {
            const e = el as HTMLInputElement;
            const byLabel = e.labels && e.labels.length > 0;
            return !byLabel && !e.getAttribute("aria-label") && !e.getAttribute("aria-labelledby");
          })
          .map((el) => (el as HTMLInputElement).name || el.outerHTML.slice(0, 80)),
      );
    await page.goto("/login");
    expect(await unlabelled()).toEqual([]);
    await loginViaApi(page, "Admin");
    await page.goto("/admin");
    expect(await unlabelled()).toEqual([]);
  });
});
