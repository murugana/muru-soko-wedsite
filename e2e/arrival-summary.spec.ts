import { expect, loginViaApi, showOlderUntil, test, uid, uniqueIp } from "./support/fixtures";

test.describe("arrival details: settled summary + admin notification", () => {
  test("fill → summary → reload → Edit (Cancel / change) → updated summary; admins get it in their inbox, guests don't", async ({
    page,
    browser,
    baseURL,
    makeGuest,
  }, testInfo) => {
    const party = `The Kapoor family ${uid()}`;
    const g = await makeGuest({ firstName: "Priya", partyName: party, partyAdults: 4 });
    const bystander = await makeGuest({ firstName: "Nobody" });
    const title = `Arrival: Priya ${g.lastName} (${party}, party of 4)`;

    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/travel");
    const card = page.getByTestId("arrival-details");
    const form = card.getByRole("form", { name: "Arrival details" });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await expect(card.getByTestId("arrival-summary")).toHaveCount(0);
    await form.getByLabel(/^Flight number/).fill("ek 544");
    await form.getByLabel(/^Arrival date/).fill("2026-12-08");
    await form.getByLabel(/^Landing time/).fill("03:35");
    await form.getByRole("button", { name: "Save arrival details" }).click();

    // Saved → a settled, read-only summary (no text boxes) with who added it.
    const summary = card.getByTestId("arrival-summary");
    await expect(summary).toBeVisible();
    await expect(card.getByRole("status")).toHaveText("Thank you! Your arrival details are saved.");
    await expect(summary.getByTestId("arrival-summary-flight")).toHaveText("EK 544 · Tue, Dec 8, 3:35 AM IST");
    await expect(summary.getByTestId("arrival-summary-by")).toContainText(`Added by Priya ${g.lastName} ·`);
    await expect(card.getByRole("textbox")).toHaveCount(0);
    await expect(summary).toBeFocused();

    // Still a summary after a reload.
    await page.reload();
    await expect(summary).toHaveAttribute("data-hydrated", "true");
    await expect(summary.getByTestId("arrival-summary-flight")).toHaveText("EK 544 · Tue, Dec 8, 3:35 AM IST");
    await expect(form).toHaveCount(0);

    // Edit → pre-filled form; Cancel → back without saving.
    await summary.getByRole("button", { name: "Edit" }).click();
    await expect(form.getByLabel(/^Flight number/)).toHaveValue("EK 544");
    await expect(form.getByLabel(/^Flight number/)).toBeFocused();
    await form.getByLabel(/^Flight number/).fill("XX 999");
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(summary.getByTestId("arrival-summary-flight")).toHaveText("EK 544 · Tue, Dec 8, 3:35 AM IST");
    await expect(summary.getByRole("button", { name: "Edit" })).toBeFocused();

    // Edit → change → Save → updated summary (also after a reload).
    await summary.getByRole("button", { name: "Edit" }).click();
    await form.getByLabel(/^Flight number/).fill("EK 546");
    await form.getByLabel(/^Landing time/).fill("15:30");
    await form.getByRole("button", { name: "Save arrival details" }).click();
    await expect(summary.getByTestId("arrival-summary-flight")).toHaveText("EK 546 · Tue, Dec 8, 3:30 PM IST");
    await page.reload();
    await expect(summary.getByTestId("arrival-summary-flight")).toHaveText("EK 546 · Tue, Dec 8, 3:30 PM IST");

    // No horizontal overflow at phone width with the summary.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);

    // Admin: both updates are in the inbox (newest first) and the Notify history.
    const actx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const ap = await actx.newPage();
    await loginViaApi(ap, "Admin");
    await ap.goto("/notifications");
    const items = ap.getByRole("region", { name: "Inbox" }).locator("li", { hasText: title });
    await showOlderUntil(ap, items, { min: 2 }); // the admin inbox gets every test's notifications; 30 per page
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText("Arrival update");
    await expect(items.first()).toContainText("Changed to EK 546, Tue 8 Dec 3:30 PM IST (was EK 544, Tue 8 Dec 3:35 AM IST)");
    await expect(items.nth(1)).toContainText("EK 544, Tue 8 Dec 3:35 AM IST");
    await expect(items.first().getByRole("link", { name: "View details" })).toHaveAttribute("href", "/admin#guests");
    await ap.goto("/admin#notify");
    const history = ap.getByRole("tabpanel").locator("li", { hasText: title });
    await expect(ap.getByTestId("admin-notifications")).toHaveAttribute("data-hydrated", "true");
    await showOlderUntil(ap, history, { list: "admin-notification-list", button: "admin-notifications-older" });
    await expect(history.first()).toContainText("Arrival update");
    await actx.close();

    // Guests never see it — neither the one who saved nor anyone else.
    for (const who of [g, bystander]) {
      const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
      const p = await ctx.newPage();
      await loginViaApi(p, who.lastName, who.last4);
      await p.goto("/notifications");
      await expect(p.getByRole("region", { name: "Inbox" })).toBeVisible();
      await expect(p.getByRole("region", { name: "Inbox" }).locator("li", { hasText: title })).toHaveCount(0);
      await ctx.close();
    }
  });

  test("'own way' from the home banner shows as a summary on /travel with Edit and Undo; admins are told", async ({ page, browser, baseURL, makeGuest }, testInfo) => {
    const g = await makeGuest({ firstName: "Omar" });
    await loginViaApi(page, g.lastName, g.last4);
    const put = await page.request.put("/api/me/arrival", { data: { selfArranged: true } });
    expect(put.status()).toBe(200);
    await page.goto("/travel");
    const summary = page.getByTestId("arrival-summary");
    await expect(summary).toHaveAttribute("data-kind", "self");
    await expect(summary.getByTestId("arrival-self-arranged")).toContainText("make your own way");
    await expect(summary.getByTestId("arrival-summary-by")).toContainText(`Added by Omar ${g.lastName}`);
    // Edit opens the (blank) flight form; Cancel goes back.
    await summary.getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("form", { name: "Arrival details" });
    await expect(form.getByLabel(/^Flight number/)).toHaveValue("");
    await form.getByRole("button", { name: "Cancel" }).click();
    // Undo → the empty form.
    await summary.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("arrival-details").getByRole("status")).toHaveText("Got it. Please add your flight details below.");
    await expect(form.getByLabel(/^Flight number/)).toBeFocused();
    await expect(summary).toHaveCount(0);

    const actx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const ap = await actx.newPage();
    await loginViaApi(ap, "Admin");
    await ap.goto("/notifications");
    const items = ap.getByRole("region", { name: "Inbox" }).locator("li", { hasText: `Arrival: Omar ${g.lastName}` });
    await showOlderUntil(ap, items, { min: 2 });
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText("Cleared their arrival details");
    await expect(items.nth(1)).toContainText("Will make their own way to the venue");
    await actx.close();
  });
});
