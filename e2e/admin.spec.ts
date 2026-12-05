import { request as pwRequest } from "@playwright/test";
import { apiClient, uniqueIp, expect, loginViaApi, pasteInto, test, toTsv, uid, phoneEnding, E2E_EVENT_INVITATION } from "./support/fixtures";
import fs from "node:fs";
import path from "node:path";

const SEED_SLUGS = (JSON.parse(fs.readFileSync(path.resolve("content/seed/events.json"), "utf8")) as { slug: string }[]).map((e) => e.slug);

test.describe("admin access control", () => {
  test("guests are sent away from /admin and get 403 from admin APIs; anonymous gets 401", async ({ page, request }) => {
    for (const p of ["/api/admin/events", "/api/admin/guests"]) {
      expect((await request.get(p)).status(), `anon ${p}`).toBe(401);
    }
    await loginViaApi(page, "Guest");
    await page.goto("/admin");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toHaveCount(0);
    const r = page.request;
    expect((await r.get("/api/admin/events")).status()).toBe(403);
    expect((await r.get("/api/admin/guests")).status()).toBe(403);
    expect((await r.post("/api/admin/events", { data: {} })).status()).toBe(403);
    expect((await r.post("/api/admin/notify", { data: { title: "x", body: "y" } })).status()).toBe(403);
    expect((await r.post("/api/admin/guests/upsert", { data: { guests: [] } })).status()).toBe(403);
    expect((await r.post("/api/admin/tokens", { data: { name: "x" } })).status()).toBe(403);
  });
});

test.describe("admin events (UI)", () => {
  test("create (IST) → guest sees it at the right time; edit; unpublish hides it; delete", async ({ page, browser, baseURL, makeGuest, admin }, testInfo) => {
    // A whole admin + guest journey across two browser contexts (create, edit + notify, unpublish, delete): on CI's
    // real WebKit it needs more than the default 45 s budget (it took ~50 s there), so triple the budget.
    test.slow();
    // Test events are for the `social-mixer` invitation only (the shared Guest never holds it — see support/env.ts).
    const g = await makeGuest({ invitations: [E2E_EVENT_INVITATION] });
    const title = `Henna Brunch ${uid()}`;

    // Admin creates the event in the UI, entering IST wall-clock time.
    await loginViaApi(page, "Admin");
    await page.goto("/admin");
    const form = page.getByTestId("admin-event-form");
    // Text typed before React hydrates the form is wiped on hydration (seen on WebKit).
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Category").selectOption("social");
    await form.getByLabel("Starts (IST)").fill("2026-12-09T14:00");
    await form.getByLabel("Ends (IST, optional)").fill("2026-12-09T15:30");
    // WebKit can lag applying datetime-local input before submit; make sure both values landed.
    await expect(form.getByLabel("Starts (IST)")).toHaveValue("2026-12-09T14:00");
    await expect(form.getByLabel("Ends (IST, optional)")).toHaveValue("2026-12-09T15:30");
    await form.getByLabel("Venue", { exact: true }).fill("Courtyard");
    // Invitations: nothing ticked by default (no implicit everyone); `all` isn't offered (its guests see everything).
    const audience = form.getByRole("group", { name: "Invitations" });
    await expect(audience.getByTestId("event-invitation-reach")).toHaveText("Tick at least one invitation.");
    await expect(audience.getByRole("checkbox", { name: "Everything" })).toHaveCount(0);
    await audience.getByRole("checkbox", { name: "Social mixer" }).check();
    await expect(audience.getByTestId("event-invitation-reach")).toHaveText(/^Seen by \d+ guests?\.$/);
    await form.getByRole("button", { name: "Create event" }).click();
    // Whatever the form says (confirmation, API error or a field's validation message) — so a failure shows why.
    const outcome = form.getByRole("status").or(form.getByRole("alert")).or(form.locator(".error-text"));
    await expect(outcome.first()).toBeVisible();
    expect(await outcome.allInnerTexts()).toEqual(["Event created."]);
    await expect(page.getByRole("button", { name: `Edit ${title}` })).toBeVisible();

    // Stored as UTC 08:30Z.
    const all = (await (await admin.get("/api/admin/events")).json()).events as { id: string; title: string; startsAt: string; audience: string[] }[];
    const created = all.find((e) => e.title === title)!;
    expect(created.startsAt).toBe("2026-12-09T08:30:00.000Z");
    expect(created.audience).toEqual([E2E_EVENT_INVITATION]);

    // The invited guest sees it at 2:00 PM IST (= Seattle 12:30 AM Wed) on Dec 9.
    const guestCtx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const gp = await guestCtx.newPage();
    await loginViaApi(gp, g.lastName, g.last4);
    await gp.goto("/");
    const card = gp.locator('[data-testid="event-card"]', { hasText: title });
    await expect(card).toBeVisible();
    await expect(card).toContainText("2:00");
    await expect(card).toContainText("3:30 PM");
    await expect(card).toContainText("Seattle 12:30 AM Wed");
    await expect(card.locator("xpath=ancestor::section[1]")).toHaveAttribute("aria-labelledby", "day-2026-12-09");

    // Edit: new title + time.
    await page.getByRole("button", { name: `Edit ${title}` }).click();
    const editForm = page.getByTestId("admin-event-form");
    await expect(editForm).toHaveAttribute("aria-label", `Edit ${title}`);
    await expect(editForm.getByLabel("Starts (IST)")).toHaveValue("2026-12-09T14:00");
    const title2 = `${title} (moved)`;
    await editForm.getByLabel("Title").fill(title2);
    await editForm.getByLabel("Starts (IST)").fill("2026-12-09T13:00");
    await editForm.getByLabel("Notify guests about this change").check();
    await editForm.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("button", { name: `Edit ${title2}` })).toBeVisible();
    await gp.reload();
    const card2 = gp.locator('[data-testid="event-card"]', { hasText: title2 });
    await expect(card2).toContainText("1:00");
    // "Notify guests" → a schedule-update notification for the event's audience.
    await gp.goto("/notifications");
    const update = gp.getByRole("region", { name: "Inbox" }).locator("li", { hasText: `Updated: ${title2}` });
    await expect(update).toContainText("Schedule update");
    await expect(update).toContainText("1:00 PM IST");
    await gp.goto("/");

    // Unpublish → disappears for the guest, stays (as Draft) for the admin.
    await page.getByRole("button", { name: `Edit ${title2}` }).click();
    const unpublishForm = page.getByTestId("admin-event-form");
    await expect(unpublishForm).toHaveAttribute("aria-label", `Edit ${title2}`);
    await unpublishForm.getByLabel("Published").uncheck();
    await unpublishForm.getByRole("button", { name: "Save changes" }).click();
    await expect(page.locator("li", { hasText: title2 }).getByText("Draft")).toBeVisible();
    await gp.reload();
    await expect(gp.locator('[data-testid="event-card"]', { hasText: title2 })).toHaveCount(0);

    // Delete (confirm dialog).
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: `Delete ${title2}` }).click();
    await expect(page.getByRole("button", { name: `Edit ${title2}` })).toHaveCount(0);
    const after = (await (await admin.get("/api/admin/events")).json()).events as { title: string }[];
    expect(after.find((e) => e.title === title2)).toBeUndefined();
    await guestCtx.close();
  });

  test("invitations: only invited guests see an event (and the seeded Guest never sees a test event)", async ({ baseURL, makeGuest, createEvent }, testInfo) => {
    const tagged = await makeGuest({ invitations: [E2E_EVENT_INVITATION] });
    const other = await makeGuest({ invitations: ["marriage"] });
    const ev = await createEvent({ title: `Cousins Night ${uid()}`, startsAt: "2026-12-08T15:00:00.000Z" });

    const a = await apiClient(baseURL!, testInfo, tagged.lastName, tagged.last4);
    const b = await apiClient(baseURL!, testInfo, other.lastName, other.last4);
    const c = await apiClient(baseURL!, testInfo, "Guest");
    const slugs = async (ctx: typeof a) => ((await (await ctx.get("/api/events")).json()).events as { slug: string }[]).map((e) => e.slug);
    expect(await slugs(a)).toContain(ev.slug);
    expect(await slugs(b)).not.toContain(ev.slug);
    expect(await slugs(c)).not.toContain(ev.slug);
    // Calendar respects the invitations too.
    expect((await b.get(`/calendar/${ev.slug}`)).status()).toBe(404);
    expect((await a.get(`/calendar/${ev.slug}`)).status()).toBe(200);
    for (const x of [a, b, c]) await x.dispose();
  });

  test("validation errors are shown inline (an event needs an invitation)", async ({ page, admin }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/admin");
    const form = page.getByTestId("admin-event-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByRole("button", { name: "Create event" }).click();
    await expect(form.getByLabel("Title")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByLabel("Starts (IST)")).toHaveAttribute("aria-invalid", "true");
    await expect(form.getByRole("group", { name: "Invitations" })).toContainText("Choose at least one invitation");
    // The API refuses an event without an invitation too.
    const res = await admin.post("/api/admin/events", {
      data: { title: "No one", category: "social", venueName: "x", startsAt: "2026-12-09T08:00:00.000Z", audience: [] },
    });
    expect(res.status()).toBe(400);
    expect((await res.json()).issues.audience).toBe("Choose at least one invitation");
  });

  test("visibility matrix: each invitation sees its seeded events; none → reception only; several combine", async ({ page, baseURL, makeGuest }, testInfo) => {
    const cases: [string[], string[]][] = [
      [["marriage", "reception", "resort-events", "social-mixer", "mehendi"], ["mehendi", "beach-games", "welcome-mixer", "muhurtham", "wedding-lunch", "reception"]],
      [["all"], ["mehendi", "beach-games", "welcome-mixer", "muhurtham", "wedding-lunch", "reception"]], // retired "all" = every invitation
      [["marriage"], ["muhurtham", "wedding-lunch"]],
      [["reception"], ["reception"]],
      [[], ["reception"]],
      [["resort-events"], ["beach-games", "welcome-mixer"]],
      [["social-mixer"], ["welcome-mixer"]],
      [["mehendi"], ["mehendi"]],
      [["mehendi", "marriage"], ["mehendi", "muhurtham", "wedding-lunch"]],
      [["marriage", "reception"], ["muhurtham", "wedding-lunch", "reception"]],
    ];
    for (const [invitations, expected] of cases) {
      const g = await makeGuest({ invitations });
      const c = await apiClient(baseURL!, testInfo, g.lastName, g.last4);
      const slugs = ((await (await c.get("/api/events")).json()).events as { slug: string }[]).map((e) => e.slug);
      // Only the seeded events: other tests' events (social-mixer) may be visible to "social-mixer" guests.
      expect(slugs.filter((s) => SEED_SLUGS.includes(s)), JSON.stringify(invitations)).toEqual(expected);
      await c.dispose();
    }
    // In the browser: a guest with no invitation sees just the reception on the home page.
    const none = await makeGuest({ firstName: "Nia" });
    await loginViaApi(page, none.lastName, none.last4);
    await page.goto("/");
    await expect(page.getByTestId("event-card")).toHaveCount(1);
    await expect(page.getByTestId("event-card")).toHaveAttribute("data-event-slug", "reception");
  });
});

test.describe("admin notify + guests", () => {
  test("broadcast from the Notify tab appears in a guest's inbox", async ({ page, browser, baseURL }, testInfo) => {
    const title = `Shuttle times changed ${uid()}`;
    await loginViaApi(page, "Admin");
    await page.goto("/admin");
    await page.getByRole("tab", { name: "Notify" }).click();
    await expect(page).toHaveURL(/#notify$/);
    const form = page.getByTestId("admin-notify-form");
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Message").fill("The 6 PM shuttle now leaves at 6:15 PM.");
    await form.getByLabel("Link (optional)").fill("/transport");
    // No implicit everyone: Send stays disabled until an invitation is ticked.
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await expect(form.getByRole("button", { name: /^Send/ })).toBeDisabled();
    // The shared Guest holds "marriage".
    await form.getByRole("group", { name: "Send to" }).getByRole("checkbox", { name: /^Wedding \(\d+ guests?\)$/ }).check();
    await form.getByRole("button", { name: /^Send to \d+ guests?$/ }).click();
    await expect(form.getByRole("status")).toContainText(/Sent to \d+ device/);
    await expect(page.getByRole("tabpanel").getByText(title)).toBeVisible(); // history

    const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": `10.201.${testInfo.parallelIndex}.${Math.floor(Math.random() * 250)}` } });
    const gp = await ctx.newPage();
    await loginViaApi(gp, "Guest");
    await gp.goto("/notifications");
    const item = gp.getByRole("region", { name: "Inbox" }).locator("li", { hasText: title });
    await expect(item).toBeVisible();
    await expect(item).toContainText("From us");
    await expect(item).toContainText("6:15 PM");
    await expect(item.getByRole("link", { name: "View details" })).toHaveAttribute("href", "/transport");
    await ctx.close();
  });

  test("Notify to the Mehendi invitation: an invitee gets it; a guest with no invitation / the shared Guest don't", async ({ page, baseURL, makeGuest }, testInfo) => {
    const tagged = await makeGuest({ invitations: ["mehendi"] });
    const untagged = await makeGuest();
    const title = `Mehendi starts soon ${uid()}`;

    await loginViaApi(page, "Admin");
    await page.goto("/admin#notify");
    const form = page.getByTestId("admin-notify-form");
    // Ticking a box before React hydrates would be lost (seen on WebKit).
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel("Title").fill(title);
    await form.getByLabel("Message").fill("Henna on the lawn at 4 PM.");
    const sendTo = form.getByRole("group", { name: "Send to" });
    await expect(sendTo.getByTestId("notify-invitation-reach")).toHaveText("Tick at least one invitation to send to.");
    await expect(form.getByRole("button", { name: /^Send/ })).toBeDisabled();
    await expect(sendTo.getByRole("checkbox", { name: /^No invitation set \(\d+ guests?\)$/ })).toBeVisible();
    // Other tests invite guests to the Mehendi in parallel, so don't pin the count.
    await sendTo.getByRole("checkbox", { name: /^Mehendi \(\d+ guests?\)$/ }).check();
    await expect(sendTo.getByTestId("notify-invitation-reach")).toHaveText(/^Reaches \d+ guests?\.$/);
    await form.getByRole("button", { name: /^Send to \d+ guests?$/ }).click();
    await expect(form.getByRole("status")).toContainText(/Sent to \d+ devices? \(Mehendi\)\./);
    await expect(page.getByRole("tabpanel").getByText(title)).toBeVisible(); // history

    const inboxTitles = async (lastName: string, last4: string) => {
      const c = await apiClient(baseURL!, testInfo, lastName, last4);
      const list = ((await (await c.get("/api/notifications")).json()).notifications as { title: string }[]).map((n) => n.title);
      await c.dispose();
      return list;
    };
    expect(await inboxTitles(untagged.lastName, untagged.last4)).not.toContain(title);
    expect(await inboxTitles("Guest", "0000")).not.toContain(title);

    // The tagged guest sees it in /notifications.
    await page.context().clearCookies();
    await loginViaApi(page, tagged.lastName, tagged.last4);
    await page.goto("/notifications");
    await expect(page.getByRole("region", { name: "Inbox" }).locator("li", { hasText: title })).toContainText("Henna on the lawn");
    // ...and the untagged one does not.
    await page.context().clearCookies();
    await loginViaApi(page, untagged.lastName, untagged.last4);
    await page.goto("/notifications");
    await expect(page.getByRole("region", { name: "Inbox" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Inbox" }).locator("li", { hasText: title })).toHaveCount(0);
  });

  test("/admin#notify and #guests deep-link to tabs", async ({ page }) => {
    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await expect(page.getByTestId("admin-guest-table")).toBeVisible();
    await page.goto("/admin#notify");
    await page.reload();
    await expect(page.getByTestId("admin-notify-form")).toBeVisible();
  });

  test("guest table (UI): rows pasted from a spreadsheet → preview shows what would change, Save applies it; the guest logs in and sees the hotel", async ({ page, browser, baseURL }, testInfo) => {
    const last = `Iyer${uid()}`;
    // A hotel name with a comma: TAB-separated rows keep it whole.
    const hotel = `Sea Breeze Inn, Kovalam ${uid()}`;
    const rows = [
      { firstName: "Priya", lastName: last, phone: phoneEnding("4321"), invitations: ["mehendi", "marriage"], hotelName: hotel, stayingOnProperty: false, notes: "Sea view" },
      { firstName: "Ravi", lastName: `${last}-Raman`, phone: phoneEnding("8765"), stayingOnProperty: false, hotelName: hotel },
    ];
    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    const bulk = page.getByTestId("admin-guest-table");
    await expect(bulk).toHaveAttribute("data-hydrated", "true");
    await pasteInto(bulk.getByLabel("Row 1 · First name"), toTsv(rows));
    await expect(bulk.getByLabel("Row 1 · Hotel")).toHaveValue(hotel);
    await bulk.getByRole("button", { name: "Preview changes" }).click();
    const preview = bulk.getByTestId("guest-table");
    await expect(bulk.getByTestId("guest-preview-summary")).toContainText("2 new");
    await expect(preview.locator('[data-testid="guest-table-row"][data-status="create"]')).toHaveCount(2);
    await expect(preview.getByTestId("guest-table-row").first().getByTestId("hotel-new")).toHaveText("new hotel");
    // Nothing was saved by the preview.
    await expect(page.getByRole("listitem").filter({ hasText: `Priya ${last}` })).toHaveCount(0);

    await bulk.getByRole("button", { name: "Save 2 guests" }).click();
    await expect(bulk.getByRole("status")).toHaveText("Saved: 2 added · 0 updated · 0 unchanged.");
    await expect(page.getByRole("listitem").filter({ hasText: `Priya ${last}` })).toBeVisible();

    // Same rows again with one change → preview says update (notes) and unchanged.
    rows[0].notes = "Garden view";
    await pasteInto(bulk.getByLabel("Row 1 · First name"), toTsv(rows));
    await bulk.getByRole("button", { name: "Preview changes" }).click();
    await expect(preview.getByTestId("guest-table-row").nth(0)).toHaveAttribute("data-status", "update");
    await expect(preview.getByTestId("guest-table-row").nth(1)).toHaveAttribute("data-status", "unchanged");
    await expect(preview.locator('[data-changed="true"]')).toHaveCount(1);
    await bulk.getByRole("button", { name: "Save 1 guest" }).click();
    await expect(bulk.getByRole("status")).toHaveText("Saved: 0 added · 1 updated · 1 unchanged.");

    // The guest logs in through the UI (name matching ignores case) and sees the hotel exactly as pasted.
    const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const gp = await ctx.newPage();
    await gp.goto("/login");
    await gp.getByLabel("Last name").fill(last.toLowerCase());
    await gp.getByLabel("Last 4 digits of your phone").fill("4321");
    await expect(gp.getByRole("button", { name: "Enter" })).toBeEnabled();
    await gp.getByRole("button", { name: "Enter" }).click();
    await expect(gp.getByText("Vanakkam, Priya")).toBeVisible();
    await gp.goto("/accommodation");
    await expect(gp.getByTestId("accommodation-details")).toContainText(hotel);
    await expect(gp.getByTestId("accommodation-details")).toContainText("Garden view");
    // Hyphenated last name: hyphen ignored at login.
    await gp.context().clearCookies();
    const r = await gp.request.post("/api/auth/login", { data: { lastName: `${last} Raman`, phoneLast4: "8765" } });
    expect(r.status()).toBe(200);
    await ctx.close();
  });

  test("Edit a guest's room in the Guests tab; the guest sees it", async ({ page, browser, baseURL, admin, makeGuest }, testInfo) => {
    const [from, to] = [`E${uid()}`.slice(0, 12), `F${uid()}`.slice(0, 12)];
    expect((await admin.post("/api/admin/rooms", { data: { rooms: [{ label: from, roomNumber: "101" }, { label: to, roomNumber: "512" }] } })).status()).toBe(200);
    const g = await makeGuest({ room: from });
    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByPlaceholder("Search guests").fill(g.lastName);
    await page.getByRole("button", { name: `Edit ${g.firstName} ${g.lastName}` }).click();
    const form = page.getByRole("form", { name: `Edit ${g.firstName} ${g.lastName}` });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    const room = form.locator('select[name="room"]');
    await expect(room).toHaveValue(from);
    await room.selectOption(to);
    await expect(room).toHaveValue(to);
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(form.getByRole("status")).toHaveText(`Saved ${g.firstName} ${g.lastName}.`);
    await expect(page.getByRole("list", { name: "Guest list" }).locator("li", { hasText: `${g.firstName} ${g.lastName}` })).toContainText(`room ${to}`);
    await expect(page.getByRole("list", { name: "Guest list" }).locator("li", { hasText: `${g.firstName} ${g.lastName}` }).getByTestId("guest-invitations")).toHaveText(
      /No invitation set → reception only/,
    );
    // Invite them to the Mehendi too: the chips update and the guest's schedule follows.
    await form.getByRole("group", { name: "Invitation" }).getByRole("checkbox", { name: "Mehendi" }).check();
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(form.getByRole("status")).toHaveText(`Saved ${g.firstName} ${g.lastName}.`);
    await expect(page.getByRole("list", { name: "Guest list" }).locator("li", { hasText: `${g.firstName} ${g.lastName}` }).getByTestId("invitation-chip")).toHaveText(["Mehendi"]);

    const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const gp = await ctx.newPage();
    await loginViaApi(gp, g.lastName, g.last4);
    await gp.goto("/accommodation");
    await expect(gp.getByTestId("accommodation-details")).toContainText("512");
    await gp.goto("/");
    await expect(gp.locator("#event-mehendi")).toBeVisible();
    await expect(gp.locator("#event-reception")).toHaveCount(0); // invited now → no longer "reception only"
    await ctx.close();
  });

  test("API token: created in /admin, a Bearer request can dry-run and apply an upsert; revoked → 401", async ({ page, baseURL }, testInfo) => {
    await loginViaApi(page, "Admin");
    await page.goto("/admin#test");
    const section = page.getByTestId("admin-api-tokens");
    const name = `E2E ${uid()}`;
    await expect(section.getByRole("form", { name: "Create API token" })).toHaveAttribute("data-hydrated", "true");
    await section.getByLabel("Token name").fill(name);
    await section.getByRole("button", { name: "Create token" }).click();
    const secretBox = section.getByTestId("api-token-secret");
    await expect(secretBox).toHaveValue(/^mst_/);
    const secret = await secretBox.inputValue();
    await expect(section.getByTestId("api-token-row").filter({ hasText: name })).toContainText(secret.slice(0, 12));

    const api = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo), authorization: `Bearer ${secret}` } });
    const guest = { firstName: "Tok", lastName: `Bearer${uid()}`, phone: phoneEnding("2468"), notes: "7" };
    const dry = await api.post("/api/admin/guests/upsert", { data: { guests: [guest], dryRun: true } });
    expect(dry.status()).toBe(200);
    expect((await dry.json()).results[0].action).toBe("create");
    const real = await api.post("/api/admin/guests/upsert", { data: { guests: [guest] } });
    expect(real.status()).toBe(200);
    expect((await real.json()).summary.created).toBe(1);
    // A token is never a guest session.
    expect((await api.get("/api/me")).status()).toBe(401);

    await page.reload();
    const row = section.getByTestId("api-token-row").filter({ hasText: name });
    await expect(row).toContainText("last used");
    page.once("dialog", (d) => d.accept());
    await row.getByRole("button", { name: `Revoke ${name}` }).click();
    await expect(row).toHaveAttribute("data-revoked", "true");
    expect((await api.post("/api/admin/guests/upsert", { data: { guests: [guest], dryRun: true } })).status()).toBe(401);
    await api.dispose();
  });
});
