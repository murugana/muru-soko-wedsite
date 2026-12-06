import { expect, loginViaApi, phoneEnding, test, uid, uniqueIp } from "./support/fixtures";

/** Guest rows of the admin list (one per guest, the "Guests" view). */
const guestRows = (page: import("@playwright/test").Page) =>
  page.getByRole("list", { name: "Guest list" }).getByRole("listitem").filter({ has: page.getByTestId("guest-arrival") });

test.describe("arrival: making our own way, admin overview and reminders", () => {
  test("a guest taps “We'll get there ourselves”: banner gone, /travel shows it, admin sees it and the party is no longer missing", async ({
    page,
    browser,
    baseURL,
    makeGuest,
    admin,
  }, testInfo) => {
    const party = `The Menon family ${uid()}`;
    const anu = await makeGuest({ firstName: "Anu", partyName: party, partyAdults: 2 });
    const babu = await makeGuest({ firstName: "Babu", partyName: party, partyAdults: 2, lastName: anu.lastName + "b" });

    // Admin: both are listed as missing arrival (filter + search).
    const actx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const ap = await actx.newPage();
    await loginViaApi(ap, "Admin");
    await ap.goto("/admin#guests");
    await ap.getByLabel("Show only missing arrival").check();
    await ap.getByPlaceholder("Search guests").fill(anu.lastName);
    await expect(guestRows(ap)).toHaveCount(2);
    await expect(ap.getByTestId("arrival-missing-count")).toHaveText(/guests? in \d+ part(y|ies) ha(s|ve) no arrival details yet/);

    // Guest: one tap on the home banner.
    await loginViaApi(page, anu.lastName, anu.last4);
    await page.goto("/");
    const banner = page.getByTestId("arrival-banner");
    await expect(banner).toHaveAttribute("data-hydrated", "true");
    // At the top of the page with both actions side by side (stacked on phones).
    expect(await page.locator("main#main > *").first().getAttribute("data-testid")).toBe("arrival-banner");
    await expect(banner.getByRole("link", { name: "Add flight details" })).toBeVisible();
    const ownWay = banner.getByRole("button", { name: "We'll get there ourselves" });
    await expect(ownWay).toBeVisible();
    // Babu has no answer yet either: first "who for?" — just me, or everyone without an answer.
    await ownWay.click();
    const who = banner.getByRole("group", { name: "Who's making their own way?" });
    await expect(who.getByRole("button", { name: "Just me" })).toBeVisible();
    await who.getByRole("button", { name: "Everyone in my party who hasn't answered (2)" }).click();
    await expect(page.getByTestId("arrival-banner-done")).toContainText("your party will make its own way");
    await expect(page.getByTestId("arrival-banner-done").getByRole("link", { name: "Getting There page" })).toHaveAttribute("href", "/travel#arrival");
    await expect(page.getByRole("status").filter({ hasText: "your party will make its own way" })).toBeVisible();
    expect(await page.locator("main#main > *").first().getAttribute("data-testid")).toBe("arrival-banner-done");
    await expect(page.getByTestId("arrival-banner")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(`Vanakkam, ${anu.firstName}`)).toBeVisible();
    await expect(page.getByTestId("arrival-banner")).toHaveCount(0);
    await expect(page.getByTestId("arrival-banner-done")).toHaveCount(0);

    // /travel shows the state (and could undo it).
    await page.goto("/travel");
    const card = page.getByTestId("arrival-details");
    await expect(card.getByTestId("arrival-self-arranged")).toContainText("make your own way");
    await expect(card.getByRole("button", { name: "Undo" })).toBeVisible();

    // The banner said it for everyone in the party without an answer: the other member has no banner either.
    const gctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const gp = await gctx.newPage();
    await loginViaApi(gp, babu.lastName, babu.last4);
    await gp.goto("/");
    await expect(gp.getByText(`Vanakkam, ${babu.firstName}`)).toBeVisible();
    await expect(gp.getByTestId("arrival-banner")).toHaveCount(0);
    // …and Babu is told who answered for them (their inbox; pushed to their devices, if any).
    await gp.goto("/notifications");
    await expect(gp.getByText(`Anu ${anu.lastName} told us you'll make your own way to the venue.`)).toBeVisible();
    await gctx.close();

    // Admin: no longer missing; rows say who set it.
    await ap.reload();
    await ap.getByLabel("Show only missing arrival").check();
    await ap.getByPlaceholder("Search guests").fill(anu.lastName);
    await expect(ap.getByRole("list", { name: "Guest list" })).toContainText("No guests match.");
    await ap.getByLabel("Show only missing arrival").uncheck();
    await expect(guestRows(ap)).toHaveCount(2);
    // (Babu's row mentions "set by Anu …", so pick Anu's row as the one without "set by".)
    await expect(guestRows(ap).filter({ hasText: `Anu ${anu.lastName}` }).filter({ hasNotText: "set by" }).getByTestId("guest-arrival")).toHaveText(
      "Arrival: making their own way",
    );
    await expect(guestRows(ap).filter({ hasText: `Babu ${babu.lastName}` }).getByTestId("guest-arrival")).toHaveText(
      `Arrival: making their own way (set by Anu ${anu.lastName})`,
    );
    await actx.close();

    // The reminder's recipients no longer include this party.
    const dry = await admin.post("/api/admin/notify/arrival-reminder", { data: { dryRun: true } });
    expect(dry.status()).toBe(200);
    const names = JSON.stringify((await dry.json()).parties);
    expect(names).not.toContain(anu.lastName);
  });

  test("“Remind missing guests” reaches only guests still missing arrival details", async ({ page, browser, baseURL, makeGuest }, testInfo) => {
    const tagLast = `Rem${uid()}`;
    const missing = await makeGuest({ firstName: "Mira", lastName: `${tagLast}a`, partyName: `Missing ${uid()}` });
    const flyer = await makeGuest({ firstName: "Farah", lastName: `${tagLast}b`, arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" });
    const own = await makeGuest({ firstName: "Omar", lastName: `${tagLast}c`, arrivalSelfArranged: true });
    const title = `Flights please ${uid()}`;

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    const reminder = page.getByTestId("arrival-reminder");
    await expect(reminder).toHaveAttribute("data-hydrated", "true");
    await reminder.getByRole("button", { name: "Remind missing guests" }).click();
    const confirm = page.getByTestId("arrival-reminder-confirm");
    await expect(confirm.getByTestId("arrival-reminder-reach")).toContainText(/This reminder goes to \d+ guests? in \d+ part(y|ies)/);
    await confirm.getByText("Who gets it").click();
    const recipients = confirm.getByTestId("arrival-reminder-recipients");
    await expect(recipients).toContainText(`Mira ${missing.lastName}`);
    await expect(recipients).not.toContainText(flyer.lastName);
    await expect(recipients).not.toContainText(own.lastName);
    await confirm.getByLabel("Reminder title").fill(title);
    await confirm.getByRole("button", { name: /^Send to \d+ guests?$/ }).click();
    await expect(reminder.getByRole("status")).toContainText(/Reminder sent to \d+ guests?/);

    const inboxOf = async (g: { lastName: string; last4: string }) => {
      const ctx = await browser.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
      const p = await ctx.newPage();
      await loginViaApi(p, g.lastName, g.last4);
      await p.goto("/notifications");
      const inbox = p.getByRole("region", { name: "Inbox" });
      await expect(inbox).toBeVisible();
      return { ctx, inbox };
    };
    const m = await inboxOf(missing);
    const item = m.inbox.locator("li", { hasText: title });
    await expect(item).toBeVisible();
    await expect(item.getByRole("link", { name: "View details" })).toHaveAttribute("href", "/travel#arrival");
    await m.ctx.close();
    for (const g of [flyer, own]) {
      const x = await inboxOf(g);
      await expect(x.inbox.locator("li", { hasText: title })).toHaveCount(0);
      await x.ctx.close();
    }
  });

  test("party picker joins an existing party; By party view shows members, arrival and devices; no-devices filter", async ({ page, makeGuest, baseURL }, testInfo) => {
    const party = `The Kumar family ${uid()}`;
    const first = await makeGuest({ firstName: "Kiran", partyName: party, partyAdults: 3 });
    // Kiran has notifications on (one device).
    const { request: pwRequest } = await import("@playwright/test");
    const kctx = await pwRequest.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    expect((await kctx.post("/api/auth/login", { data: { lastName: first.lastName, phoneLast4: first.last4 } })).status()).toBe(200);
    const sub = await kctx.post("/api/push/subscribe", {
      data: { subscription: { endpoint: `https://push.invalid/e2e/${uid()}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } },
    });
    expect(sub.status()).toBe(201);
    await kctx.dispose();

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    const form = page.getByRole("form", { name: "Add guest", exact: true });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    const last = first.lastName + "k";
    await form.getByLabel("First name").fill("Kala");
    await form.getByLabel("Last name").fill(last);
    await form.getByLabel(/^Phone/).fill(phoneEnding("5150"));
    const partyField = form.getByRole("combobox", { name: /^Party name/ });
    await partyField.fill(`${party} x`);
    await expect(form.getByTestId("party-hint")).toHaveAttribute("data-kind", "new");
    await partyField.fill(party.toUpperCase());
    await expect(form.getByTestId("party-hint")).toHaveText(`Will join ${party} (1 guest)`);
    await form.getByRole("button", { name: "Add guest" }).click();
    await expect(form.getByRole("status")).toHaveText(`Added Kala ${last}.`);

    await page.getByPlaceholder("Search guests").fill(first.lastName);
    await page.getByRole("button", { name: "By party" }).click();
    const card = page.getByTestId("party-group").filter({ hasText: party });
    await expect(card).toHaveCount(1);
    await expect(card).toHaveAttribute("data-party", party); // saved with the existing spelling
    await expect(card).toContainText(`Kiran ${first.lastName}`);
    await expect(card).toContainText(`Kala ${last}`);
    await expect(card.getByTestId("party-size")).toContainText("2 on the list · party size 3");
    await expect(card.getByTestId("party-arrival")).toHaveText("Arrival: not entered yet");
    await expect(card.getByTestId("party-devices")).toHaveText("Notifications on: 1 of 2");

    await page.getByRole("button", { name: "Guests", exact: true }).click();
    await page.getByLabel("Show only guests with no devices").check();
    await expect(guestRows(page)).toHaveCount(1);
    await expect(guestRows(page)).toContainText(`Kala ${last}`);
    await expect(page.getByTestId("device-summary")).toHaveText(/^\d+ of \d+ guests have notifications on\.$/);
  });
});
