import { expect, loginViaApi, test, uid, uniqueIp } from "./support/fixtures";

/**
 * Help (support requests): a guest asks on /support, a manager replies and an admin resolves in Admin → Support; the
 * guest sees each step, gets notified, and writing again reopens it. The helpers' links open the request.
 */
test.describe("support requests", () => {
  test("guest asks → manager replies → admin resolves → guest reopens; everyone involved is notified", async ({ page, browser, makeGuest, admin }, testInfo) => {
    test.slow();
    const id = uid();
    const subject = `Airport pickup ${id}`;
    const guest = await makeGuest({ firstName: "Hema" });
    const manager = await makeGuest({ firstName: "Mani", role: "manager" });
    const baseURL = testInfo.project.use.baseURL!;
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
    const device = { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch };
    const helper = async (lastName: string, last4: string) => {
      const ctx = await browser.newContext({ ...device, baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
      const p = await ctx.newPage();
      await loginViaApi(p, lastName, last4);
      return p;
    };

    // The guest finds Help in the menu and asks.
    await loginViaApi(page, guest.lastName, guest.last4);
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /^Help/ }).click();
    await expect(page).toHaveURL(/\/support$/);
    await expect(page.getByTestId("support-empty")).toBeVisible();
    const form = page.getByTestId("support-new");
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(form.getByText("What is it about is required")).toBeVisible();
    await form.getByLabel("What is it about?").fill(subject);
    await form.getByLabel("Your message").fill("We land at 3 AM — is there a car?");
    await form.getByRole("button", { name: "Send request" }).click();
    await expect(page.getByTestId("support-sent")).toBeVisible();
    const mine = page.getByTestId("support-open").getByTestId("support-request").filter({ hasText: subject });
    await expect(mine.getByTestId("support-status")).toHaveText("Open");
    await expect(mine.getByTestId("support-message")).toHaveCount(1);
    // No sideways scrolling at phone width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Every admin and manager is told about the new request.
    const n = await admin.get("/api/admin/notifications?kind=support-request");
    const newOnes = ((await n.json()).notifications as { title: string; body: string; url: string; recipientNames: string[] }[]).filter((x) => x.body.startsWith(subject));
    expect(newOnes).toHaveLength(1);
    expect(newOnes[0].title).toBe(`Help request from Hema ${guest.lastName}`);
    expect(newOnes[0].recipientNames).toEqual(expect.arrayContaining(["Admin Admin", `Mani ${manager.lastName}`]));
    expect(newOnes[0].recipientNames).not.toContain(`Hema ${guest.lastName}`);

    // The manager follows the notification's link: Admin → Support opens that request; they reply.
    const m = await helper(manager.lastName, manager.last4);
    await m.goto(newOnes[0].url);
    const item = m.getByTestId("support-queue-item").filter({ hasText: subject });
    await expect(item.locator("details")).toHaveAttribute("open", "");
    await expect(item).toContainText("We land at 3 AM");
    await item.getByTestId("support-staff-reply").getByLabel("Reply").fill("Yes — a driver will meet you.");
    await item.getByTestId("support-staff-reply").getByRole("button", { name: "Send reply" }).click();
    await expect(item.getByTestId("support-message")).toHaveCount(2);
    await expect(item.getByTestId("support-message").last()).toContainText("You");

    // The guest is notified and sees the reply.
    await page.goto("/notifications");
    await expect(page.getByTestId("inbox-item").filter({ hasText: `Mani ${manager.lastName} replied: ${subject}` })).toBeVisible();
    await page.goto("/support");
    await expect(mine.getByTestId("support-message").last()).toContainText("Yes — a driver will meet you.");
    await expect(mine.getByTestId("support-message").last()).toContainText(`Mani ${manager.lastName}`);

    // An admin resolves it with a message.
    const a = await helper("Admin", "0000");
    await a.goto("/admin#support");
    const adminItem = a.getByTestId("support-queue-item").filter({ hasText: subject });
    await adminItem.locator("summary").click();
    await adminItem.getByTestId("support-resolve").getByRole("button", { name: "Resolve" }).click();
    await expect(adminItem.getByTestId("support-resolve").getByRole("alert")).toHaveText("Resolution message is required");
    await adminItem.getByTestId("support-resolve").getByLabel("Resolution message").fill("Driver booked: Ravi.");
    await adminItem.getByTestId("support-resolve").getByRole("button", { name: "Resolve" }).click();
    // It leaves the Open list; Resolved shows it.
    await expect(a.getByTestId("support-queue-item").filter({ hasText: subject })).toHaveCount(0);
    await a.getByTestId("support-filter-resolved").click();
    await expect(a.getByTestId("support-queue-item").filter({ hasText: subject })).toHaveAttribute("data-status", "resolved");

    // The guest sees it resolved, with the resolution; the manager (who acted) is told too.
    await page.goto("/support");
    const done = page.getByTestId("support-resolved").getByTestId("support-request").filter({ hasText: subject });
    await expect(done.getByTestId("support-status")).toHaveText("Resolved");
    await expect(done.locator('[data-kind="resolution"]')).toContainText("Resolved by Admin Admin");
    await expect(done.locator('[data-kind="resolution"]')).toContainText("Driver booked: Ravi.");
    await m.goto("/notifications");
    await expect(m.getByTestId("inbox-item").filter({ hasText: `Resolved: ${subject}` })).toBeVisible();

    // Writing again reopens it; the helpers are told.
    await expect(done.getByText("Writing again will reopen this request.")).toBeVisible();
    await done.getByTestId("support-reply").getByLabel("Reply").fill("Our flight moved to 5 AM.");
    await done.getByTestId("support-reply").getByRole("button", { name: "Send" }).click();
    const reopened = page.getByTestId("support-open").getByTestId("support-request").filter({ hasText: subject });
    await expect(reopened.getByTestId("support-status")).toHaveText("Open");
    await expect(reopened.locator('[data-kind="reopened"]')).toContainText("Our flight moved to 5 AM.");
    await m.goto("/notifications");
    await expect(m.getByTestId("inbox-item").filter({ hasText: `Hema ${guest.lastName} reopened: ${subject}` })).toBeVisible();

    await m.context().close();
    await a.context().close();
  });

  test("other guests never see someone else's request, and guests can't use the helpers' API", async ({ page, makeGuest }) => {
    const owner = await makeGuest({ firstName: "Owen" });
    const other = await makeGuest({ firstName: "Olga" });
    await loginViaApi(page, owner.lastName, owner.last4);
    const created = await page.request.post("/api/support", { data: { subject: `Private ${uid()}`, message: "Just for us" } });
    expect(created.status()).toBe(201);
    const { request } = await created.json();
    await page.request.post("/api/auth/logout");
    await loginViaApi(page, other.lastName, other.last4);
    expect((await (await page.request.get("/api/support")).json()).requests).toEqual([]);
    expect((await page.request.post(`/api/support/${request.id}/messages`, { data: { body: "hi" } })).status()).toBe(404);
    expect((await page.request.get("/api/admin/support")).status()).toBe(403);
    expect((await page.request.post(`/api/admin/support/${request.id}/resolve`, { data: { resolution: "x" } })).status()).toBe(403);
  });
});
