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
    await expect(item.locator(":scope > details")).toHaveAttribute("open", "");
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
    await adminItem.locator("summary").first().click();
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

  test("authors edit their own messages and replies (marked edited); a resolution and other people's messages have no Edit", async ({ page, browser, makeGuest, admin }, testInfo) => {
    test.slow();
    const id = uid();
    const subject = `Late check-out ${id}`;
    const guest = await makeGuest({ firstName: "Esha" });
    await loginViaApi(page, guest.lastName, guest.last4);
    const created = await page.request.post("/api/support", { data: { subject, message: "Can we check out at 2 PM?" } });
    expect(created.status(), await created.text()).toBe(201);
    const requestId = ((await created.json()) as { request: { id: string } }).request.id;
    expect((await admin.post(`/api/admin/support/${requestId}/messages`, { data: { body: "Let me ask the front desk." } })).status()).toBe(200);
    expect((await admin.post(`/api/admin/support/${requestId}/resolve`, { data: { resolution: "2 PM is fine." } })).status()).toBe(200);

    // The guest edits their message on the Help page; it says "edited". The helper's reply and the resolution have no Edit.
    await page.goto("/support");
    const card = page.getByTestId("support-request").filter({ hasText: subject });
    const msgs = card.getByTestId("support-message");
    await expect(msgs).toHaveCount(3);
    await expect(card.getByTestId("support-edit")).toHaveCount(1);
    await expect(msgs.nth(1).getByTestId("support-edit")).toHaveCount(0);
    await expect(card.locator('[data-kind="resolution"]').getByTestId("support-edit")).toHaveCount(0);
    await msgs.first().getByTestId("support-edit").click();
    const edit = msgs.first().getByTestId("support-edit-form");
    await expect(edit.getByLabel("Edit your message")).toHaveValue("Can we check out at 2 PM?");
    // Cancel leaves it as it was.
    await edit.getByLabel("Edit your message").fill("something else");
    await edit.getByRole("button", { name: "Cancel" }).click();
    await expect(msgs.first()).toContainText("Can we check out at 2 PM?");
    await expect(msgs.first().getByTestId("support-edited")).toHaveCount(0);
    await msgs.first().getByTestId("support-edit").click();
    await msgs.first().getByLabel("Edit your message").fill(" ");
    await msgs.first().getByRole("button", { name: "Save" }).click();
    await expect(msgs.first().getByRole("alert")).toHaveText("Edit your message is required");
    await msgs.first().getByLabel("Edit your message").fill("Can we check out at 3 PM?");
    await msgs.first().getByRole("button", { name: "Save" }).click();
    await expect(msgs.first().getByTestId("support-edit-form")).toHaveCount(0);
    await expect(msgs.first()).toContainText("Can we check out at 3 PM?");
    await expect(msgs.first().getByTestId("support-edited")).toHaveText("· edited");
    // Still resolved: editing doesn't reopen it.
    await expect(card.getByTestId("support-status")).toHaveText("Resolved");
    await page.reload();
    await expect(msgs.first()).toContainText("Can we check out at 3 PM?");

    // The admin edits their reply in Admin → Support; the guest's message and the resolution have no Edit.
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL } = testInfo.project.use;
    const ctx = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const a = await ctx.newPage();
    await loginViaApi(a, "Admin", "0000");
    await a.goto(`/admin?request=${requestId}#support`);
    const item = a.getByTestId("support-queue-item").filter({ hasText: subject });
    const thread = item.getByTestId("support-message");
    await expect(thread).toHaveCount(3);
    await expect(thread.first()).toContainText("Can we check out at 3 PM?");
    await expect(thread.first()).toContainText("edited");
    await expect(item.getByTestId("support-edit")).toHaveCount(1);
    await thread.nth(1).getByTestId("support-edit").click();
    await thread.nth(1).getByLabel("Edit your reply").fill("I asked the front desk.");
    await thread.nth(1).getByRole("button", { name: "Save" }).click();
    await expect(thread.nth(1)).toContainText("I asked the front desk.");
    await expect(thread.nth(1).getByTestId("support-edited")).toBeVisible();
    await expect(thread.nth(2)).toContainText("2 PM is fine.");
    await ctx.close();

    // The guest sees the edited reply.
    await page.reload();
    await expect(msgs.nth(1)).toContainText("I asked the front desk.");
    await expect(msgs.nth(1).getByTestId("support-edited")).toBeVisible();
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

  test("any admin or manager assigns a request to another; the assignee is notified; History (collapsed) records it", async ({ page, makeGuest, admin }) => {
    test.slow();
    const id = uid();
    const subject = `Wheelchair at the airport ${id}`;
    const guest = await makeGuest({ firstName: "Indu" });
    const meera = await makeGuest({ firstName: "Meera", role: "manager" });
    const nila = await makeGuest({ firstName: "Nila", role: "manager" });
    await loginViaApi(page, guest.lastName, guest.last4);
    const res = await page.request.post("/api/support", { data: { subject, message: "My mother needs a wheelchair." } });
    expect(res.status(), await res.text()).toBe(201);
    const requestId = ((await res.json()) as { request: { id: string } }).request.id;

    // The admin opens it: it's already assigned to someone; History is there but collapsed.
    await loginViaApi(page, "Admin", "0000");
    await page.goto(`/admin?request=${requestId}#support`);
    const item = page.getByTestId("support-queue-item").filter({ hasText: subject });
    await expect(item.getByTestId("support-assigned-to")).toHaveText(/^Assigned to .+/);
    const history = item.getByTestId("support-history");
    await expect(history).not.toHaveAttribute("open", "");
    await expect(history.locator("summary")).toHaveText("History (1)");
    await expect(item.getByTestId("support-history-entry")).toBeHidden();

    // Assign it to a manager who doesn't have it (it may have gone to one of them: fewest open requests).
    const was = (await item.getByTestId("support-assigned-to").textContent())!.replace("Assigned to ", "");
    const to = was === `Meera ${meera.lastName}` ? `Nila ${nila.lastName}` : `Meera ${meera.lastName}`;
    await item.getByTestId("support-assignee").getByLabel("Assigned to").selectOption({ label: `${to} (manager)` });
    await expect(item.getByTestId("support-assignee").getByRole("status")).toHaveText(`Assigned to ${to}.`);
    await expect(item.getByTestId("support-assigned-to")).toHaveText(`Assigned to ${to}`);
    await expect(history.locator("summary")).toHaveText("History (2)");
    await history.locator("summary").click();
    const entries = item.getByTestId("support-history-entry");
    await expect(entries).toHaveCount(2);
    await expect(entries.first()).toContainText(`Indu ${guest.lastName} opened it · assigned to`);
    await expect(entries.last()).toContainText(`Admin Admin assigned it to ${to} (was ${was})`);

    // A reply and the resolution land in History too; anyone (here the admin, not the assignee) can resolve.
    await item.getByTestId("support-staff-reply").getByLabel("Reply").fill("Booked one at arrivals.");
    await item.getByTestId("support-staff-reply").getByRole("button", { name: "Send reply" }).click();
    await item.getByTestId("support-resolve").getByLabel("Resolution message").fill("Wheelchair booked.");
    await item.getByTestId("support-resolve").getByRole("button", { name: "Resolve" }).click();
    await page.getByTestId("support-filter-resolved").click();
    const done = page.getByTestId("support-queue-item").filter({ hasText: subject });
    // Still expanded (it was open before the filter changed).
    await expect(done.locator(":scope > details")).toHaveAttribute("open", "");
    await done.getByTestId("support-history").locator("summary").click();
    await expect(done.getByTestId("support-history-entry")).toHaveCount(4);
    await expect(done.getByTestId("support-history-entry").nth(2)).toContainText("Admin Admin replied");
    await expect(done.getByTestId("support-history-entry").nth(3)).toContainText("Admin Admin resolved it");
    await expect(done.getByTestId("support-assigned-to")).toHaveText(`Assigned to ${to}`);

    // The manager was told they were assigned.
    const n = await admin.get("/api/admin/notifications?kind=support-update");
    const mine = ((await n.json()).notifications as { title: string; recipientNames: string[] }[]).find((x) => x.title === `Admin Admin assigned you: ${subject}`);
    expect(mine?.recipientNames).toEqual([to]);
  });
});

