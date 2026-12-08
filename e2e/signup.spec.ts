import { expect, loginViaApi, test, uid, uniqueIp } from "./support/fixtures";

/**
 * Sign-up codes: an admin makes a code in Admin → Guests; a new guest opens its /join link, joins with a new party,
 * answers the welcome questions (staying / events / transport / flight / add a child) and lands on the home page;
 * Admin → Guests → Sign-up codes then lists them and their party under the code. Joining again → "sign in instead".
 */
test.describe("sign-up codes", () => {
  test("make a code → join → welcome questions → home; admin sees who signed up", async ({ page, browser }, testInfo) => {
    test.slow();
    const id = uid();
    const codeText = `J${id}`.replace(/[^A-Za-z0-9]/g, "").slice(0, 12).toUpperCase();
    const lastName = `Zz${id}`;
    const party = `The Join family ${id}`;
    const phone = `+91 98${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;

    // Admin makes the code.
    const baseURL = testInfo.project.use.baseURL!;
    const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
    const adminCtx = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
    const admin = await adminCtx.newPage();
    await loginViaApi(admin, "Admin");
    await admin.goto("/admin#guests");
    const section = admin.getByTestId("signup-codes");
    const form = section.getByTestId("signup-code-new");
    await form.getByLabel("Label (for you)").fill(`Cousins ${id}`);
    await form.getByLabel("Code (optional)").fill(codeText.toLowerCase());
    await form.getByRole("button", { name: "Make a sign-up code" }).click();
    const card = section.locator(`[data-testid="signup-code"][data-code="${codeText}"]`);
    await expect(card).toBeVisible();
    await expect(card.getByTestId("signup-code-count")).toHaveText("0 guests · 0 parties");
    await expect(card.getByTestId("signup-code-link")).toHaveText(new RegExp(`/join\\?code=${codeText}$`));
    const link = new URL((await card.getByTestId("signup-code-link").innerText()).trim()).pathname + `?code=${codeText}`;

    // A new guest joins through the link (no login needed for /join).
    await page.goto(link);
    await expect(page).toHaveURL(/\/join\?code=/);
    const join = page.getByTestId("join-form");
    await expect(join).toHaveAttribute("data-hydrated", "true");
    await expect(join.getByLabel("Sign-up code")).toHaveValue(codeText);
    await join.getByLabel("First name").fill("Kavya");
    await join.getByLabel("Last name", { exact: true }).fill(lastName);
    await join.getByLabel("Phone number").fill(phone);
    await join.getByLabel("Name your party").fill(party);
    await join.getByRole("button", { name: "Join the guest list" }).click();
    await expect(page).toHaveURL(/\/welcome$/);

    const welcome = page.getByTestId("welcome");
    await expect(welcome).toHaveAttribute("data-hydrated", "true");
    await expect(welcome.getByTestId("welcome-progress")).toHaveText("Step 1 of 7");
    await welcome.getByTestId("party-stay").selectOption("none");
    await welcome.getByRole("button", { name: "Next" }).click();
    await expect(welcome).toHaveAttribute("data-step", "attending");
    await welcome.getByRole("button", { name: "Next" }).click();
    await expect(welcome).toHaveAttribute("data-step", "needsTransport");
    await welcome.getByLabel("Yes").check();
    await welcome.getByRole("button", { name: "Next" }).click();
    await expect(welcome).toHaveAttribute("data-step", "needsReturnTransport");
    await welcome.getByLabel("No").check();
    await welcome.getByRole("button", { name: "Next" }).click();
    await expect(welcome).toHaveAttribute("data-step", "arrival");
    await welcome.getByRole("button", { name: "Next" }).click();
    await expect(welcome).toHaveAttribute("data-step", "party");
    const add = page.getByTestId("party-add");
    await add.getByLabel("First name").fill("Tara");
    await add.getByLabel("Last name").fill(lastName);
    await add.getByLabel("This is a child").check();
    await add.getByRole("button", { name: "Add to my party" }).click();
    await expect(welcome.getByTestId("welcome-added")).toContainText(`Tara ${lastName} is now in your party.`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
    await welcome.getByRole("button", { name: "Next" }).click();

    // Last step: notifications. No Next or Skip: turn them on, or say no explicitly.
    await expect(welcome).toHaveAttribute("data-step", "notifications");
    await expect(welcome.getByRole("heading", { name: "Can we send you notifications?" })).toBeVisible();
    await expect(welcome.getByRole("button", { name: "Next" })).toHaveCount(0);
    await expect(welcome.getByRole("button", { name: "Skip for now" })).toHaveCount(0);
    const notify = welcome.getByTestId("welcome-notify");
    if (testInfo.project.name === "iphone") {
      // iPhone Safari outside the Home Screen: the steps, then an explicit "later".
      await expect(notify).toHaveAttribute("data-state", "ios-needs-install");
      await expect(notify).toContainText("Add to Home Screen");
      await notify.getByRole("button", { name: "I'll do it later" }).click();
    } else {
      await expect(notify).toHaveAttribute("data-state", "default");
      await expect(notify.getByRole("button", { name: "Turn on notifications" })).toBeVisible();
      await notify.getByRole("button", { name: "No thanks" }).click();
    }
    await expect(page).toHaveURL(/\/$/);
    // Answers are saved; the home page doesn't send them back to /welcome.
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await page.goto("/party");
    const me = page.getByTestId("party-member").first();
    await expect(me.getByTestId("party-stay")).toHaveValue("none");
    await expect(me.getByTestId("party-transport").getByLabel("Yes")).toBeChecked();
    await expect(me.getByTestId("party-return-transport").getByLabel("No")).toBeChecked();

    // Admin sees them under the code.
    await admin.reload();
    const after = admin.getByTestId("signup-codes").locator(`[data-testid="signup-code"][data-code="${codeText}"]`);
    await expect(after.getByTestId("signup-code-count")).toHaveText("2 guests · 1 party");
    await after.getByText("Who signed up").click();
    const p = after.getByTestId("signup-code-party");
    await expect(p).toHaveAttribute("data-party", party);
    await expect(p.getByTestId("signup-code-member")).toHaveCount(2);
    await expect(p).toContainText(`Kavya ${lastName}`);
    await expect(p).toContainText(`Tara ${lastName} · no login`);

    // Joining again with the same name + phone → sign in instead.
    await page.context().clearCookies();
    await page.goto(link);
    await expect(join).toHaveAttribute("data-hydrated", "true");
    await join.getByLabel("First name").fill("Kavya");
    await join.getByLabel("Last name", { exact: true }).fill(lastName);
    await join.getByLabel("Phone number").fill(phone);
    await join.getByLabel("Name your party").fill(`${party} 2`);
    await join.getByRole("button", { name: "Join the guest list" }).click();
    await expect(page.getByTestId("join-message")).toContainText("You're already on the guest list.");
    await expect(page.getByTestId("join-message").getByRole("link", { name: "Sign in instead" })).toHaveAttribute("href", "/login");
    await adminCtx.close();
  });
});
