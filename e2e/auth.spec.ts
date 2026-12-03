import { expect, test, uid, uniqueIp } from "./support/fixtures";

async function fillLogin(page: import("@playwright/test").Page, lastName: string, digits: string) {
  const enter = page.getByRole("button", { name: "Enter" });
  await expect(enter).toBeEnabled(); // disabled until hydrated
  await page.getByLabel("Last name").fill(lastName);
  await page.getByLabel("Last 4 digits of your phone").fill(digits);
  await enter.click();
}

test.describe("auth", () => {
  test("unauthenticated visitors are redirected to /login", async ({ page }) => {
    for (const path of ["/", "/travel", "/notifications", "/admin"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login$/);
    }
    await expect(page.getByRole("button", { name: "Enter" })).toBeVisible();
    // Calendar downloads are gated too.
    const res = await page.request.get("/calendar/all", { maxRedirects: 0 });
    expect([302, 307]).toContain(res.status());
    expect(res.headers()["location"]).toContain("/login");
  });

  test("wrong digits show an error and keep the user on /login", async ({ page }) => {
    await page.goto("/login");
    await fillLogin(page, "Guest", "1234");
    await expect(page.locator("#login-error")).toContainText("couldn't find a guest");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("client-side validation for empty name / short digits", async ({ page }) => {
    await page.goto("/login");
    await fillLogin(page, "", "12");
    await expect(page.getByText("Please enter your last name.")).toBeVisible();
    await expect(page.getByText("Please enter exactly 4 digits.")).toBeVisible();
    // Digits field strips non-digits and keeps the LAST 4.
    const digits = page.getByLabel("Last 4 digits of your phone");
    await digits.fill("");
    await digits.pressSequentially("1a2-3b45");
    await expect(digits).toHaveValue("2345");
    // Pasting/autofilling a full phone number keeps its last 4 digits.
    await digits.fill("+1 (206) 555-1234");
    await expect(digits).toHaveValue("1234");
  });

  test("last name is case-insensitive; login lands on home and persists", async ({ page, browser, baseURL }, testInfo) => {
    await page.goto("/login");
    await fillLogin(page, "gUeSt", "0000");
    await expect(page).toHaveURL(new URL("/", baseURL).href);
    await expect(page.getByText("Vanakkam, Test")).toBeVisible();

    // Reload: still logged in.
    await page.reload();
    await expect(page.getByText("Vanakkam, Test")).toBeVisible();

    // The 400-day session cookie is persistent (not a session cookie) and httpOnly.
    const cookies = await page.context().cookies();
    const session = cookies.find((c) => c.name === "ms_session");
    expect(session).toBeTruthy();
    expect(session!.httpOnly).toBe(true);
    expect(session!.expires).toBeGreaterThan(Date.now() / 1000 + 300 * 86400);

    // A brand-new context restored from storageState (≈ closing and reopening the app) needs no re-login.
    const state = await page.context().storageState();
    const ctx2 = await browser.newContext({ storageState: state, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const page2 = await ctx2.newPage();
    await page2.goto(new URL("/", baseURL).href);
    await expect(page2.getByText("Vanakkam, Test")).toBeVisible();
    await ctx2.close();
  });

  test("a guest with two last names signs in with the full name or either part", async ({ page, makeGuest, baseURL }) => {
    test.slow(); // four form logins (WebKit in CI is much slower)
    const first = `Viswanathan${uid()}`;
    const second = `Thattamparambil${uid()}`;
    const g = await makeGuest({ firstName: "Murali", lastName: `${first} ${second}` });
    for (const typed of [`${first} ${second}`, second, first.toUpperCase(), `${first}-${second}`.toLowerCase()]) {
      await page.context().clearCookies();
      await page.goto("/login");
      await fillLogin(page, typed, g.last4);
      await expect(page, typed).toHaveURL(new URL("/", baseURL).href);
      await expect(page.getByText("Vanakkam, Murali")).toBeVisible();
    }
    // A fragment that isn't a whole word fails with the usual message.
    await page.context().clearCookies();
    await page.goto("/login");
    await fillLogin(page, first.slice(0, 6), g.last4);
    await expect(page.locator("#login-error")).toContainText("couldn't find a guest");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("visiting /login while logged in goes home", async ({ page }) => {
    await page.request.post("/api/auth/login", { data: { lastName: "Guest", phoneLast4: "0000" } });
    await page.goto("/login");
    await expect(page).toHaveURL(/\/$/);
  });

  test("logout returns to /login and the session is gone", async ({ page }) => {
    await page.request.post("/api/auth/login", { data: { lastName: "Guest", phoneLast4: "0000" } });
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect((await page.context().cookies()).find((c) => c.name === "ms_session")).toBeUndefined();
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("rate limit: after 10 failures for one name from one IP the 11th attempt gets 429 + message", async ({ page }) => {
    // This context has its own x-forwarded-for (fixture), so other tests are unaffected.
    for (let i = 0; i < 10; i++) {
      const r = await page.request.post("/api/auth/login", { data: { lastName: "Guest", phoneLast4: "9999" } });
      expect(r.status()).toBe(401);
    }
    const blocked = await page.request.post("/api/auth/login", { data: { lastName: "Guest", phoneLast4: "0000" } });
    expect(blocked.status()).toBe(429);

    await page.goto("/login");
    await fillLogin(page, "Guest", "0000");
    await expect(page.locator("#login-error")).toContainText("Too many attempts");
    await expect(page).toHaveURL(/\/login$/);
  });

  test("API: me/events/notifications require a session", async ({ page }) => {
    for (const p of ["/api/me", "/api/events", "/api/notifications"]) {
      expect((await page.request.get(p)).status(), p).toBe(401);
    }
    await page.request.post("/api/auth/login", { data: { lastName: "Guest", phoneLast4: "0000" } });
    const me = await (await page.request.get("/api/me")).json();
    expect(me.guest.lastName).toBe("Guest");
    expect(me.guest).not.toHaveProperty("phone");
  });
});
