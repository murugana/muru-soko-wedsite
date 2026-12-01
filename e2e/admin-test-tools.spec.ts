import { expect, loginViaApi, test } from "./support/fixtures";

test.describe("admin test tools", () => {
  test("home shows admin shortcuts only to admins", async ({ page, browser, baseURL }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/");
    await expect(page.getByTestId("admin-shortcut")).toBeVisible();
    await page.getByRole("link", { name: "Test notifications" }).click();
    await expect(page).toHaveURL(/\/admin#test$/);
    await expect(page.getByRole("tab", { name: "Test" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("admin-test-tools")).toBeVisible();

    const ctx = await browser.newContext({ baseURL });
    const guestPage = await ctx.newPage();
    await loginViaApi(guestPage, "Guest");
    await guestPage.goto("/");
    await expect(guestPage.getByText("Vanakkam, Test")).toBeVisible();
    await expect(guestPage.getByTestId("admin-shortcut")).toHaveCount(0);
    await ctx.close();
  });

  test("test push explains when no device is registered; reminder check runs", async ({ page }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/admin#test");
    const tools = page.getByTestId("admin-test-tools");
    await expect(tools.getByTestId("my-device-count")).toContainText("registered");
    await tools.getByRole("button", { name: "Send test to my devices" }).click();
    // The e2e admin may or may not have a device registered by other tests; either outcome is a clear message.
    await expect(tools.getByRole("alert").or(tools.getByRole("status")).first()).toBeVisible();
    await tools.getByRole("button", { name: "Run reminder check now" }).click();
    await expect(tools.getByText(/Checked — no reminders are due right now|Sent \d+ reminder/)).toBeVisible();
  });

  test("create a test event: listed as admin-only test, hidden from guests, then deleted", async ({ page, admin, browser, baseURL }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/admin#test");
    const tools = page.getByTestId("admin-test-tools");
    const form = tools.getByRole("form", { name: "Create test event" });
    await form.getByLabel("Starts in").selectOption("30");
    await form.getByLabel("Remind").selectOption("10");
    await form.getByRole("button", { name: "Create test event" }).click();
    await expect(tools.getByText(/Created “Test event \(.* IST\)”/)).toBeVisible();

    const row = tools.getByTestId("reminder-row").filter({ hasText: "Test · admins only" }).first();
    await expect(row).toBeVisible();
    await expect(row.locator("[data-status]")).toHaveText("Scheduled");

    const events = (await (await admin.get("/api/admin/events")).json()).events as { id: string; title: string; audience: string[] }[];
    const created = events.filter((e) => e.audience.includes("admin-test"));
    expect(created.length).toBeGreaterThan(0);

    // Guests never see it.
    const ctx = await browser.newContext({ baseURL });
    const guestPage = await ctx.newPage();
    await loginViaApi(guestPage, "Guest");
    const guestEvents = (await (await guestPage.request.get("/api/events")).json()).events as { id: string }[];
    for (const e of created) expect(guestEvents.some((g) => g.id === e.id)).toBe(false);
    await ctx.close();

    for (const e of created) expect((await admin.delete(`/api/admin/events/${e.id}`)).status()).toBe(204);
  });
});
