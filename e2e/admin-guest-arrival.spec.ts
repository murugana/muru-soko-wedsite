import { expect, loginViaApi, test, uid, uniqueIp } from "./support/fixtures";

/**
 * Admin → Guests → Edit: the guest's arrival (flight / own way / not entered yet). "Also for" gives the same answer to
 * party members (members without an answer are ticked by default), so Ravi's banner goes away; clearing it for both
 * brings the banner back. The list shows each guest's last login.
 */
test("an admin enters, changes and clears a guest's arrival; the party's banner follows", async ({ page, browser, makeGuest }, testInfo) => {
  test.slow();
  const party = `The Banner family ${uid()}`;
  const hema = await makeGuest({ firstName: "Hema", partyName: party });
  const ravi = await makeGuest({ firstName: "Ravi", partyName: party });

  // Ravi (another member) sees the banner while nobody in the party has answered.
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const ctx = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL: testInfo.project.use.baseURL, extraHTTPHeaders: { "x-forwarded-for": uniqueIp(testInfo) } });
  const guestPage = await ctx.newPage();
  await loginViaApi(guestPage, ravi.lastName, ravi.last4);
  const banner = async (shown: boolean) => {
    await guestPage.goto("/");
    await expect(guestPage.getByTestId("arrival-banner")).toHaveCount(shown ? 1 : 0);
  };
  await banner(true);

  await loginViaApi(page, "Admin");
  await page.goto("/admin#guests");
  const panel = page.getByRole("tabpanel");
  await panel.getByRole("searchbox").first().fill(hema.lastName);
  // Last login: Hema has never logged in; Ravi just did.
  const hemaRow = panel.getByRole("listitem").filter({ hasText: `Hema ${hema.lastName}` }).first();
  await expect(hemaRow.getByTestId("guest-last-login")).toHaveText(" · never logged in");

  const editHema = async () => {
    // A fresh load each time, so the form shows what's saved (not what was just typed).
    await page.goto("/admin#guests");
    await page.reload();
    await page.getByRole("tabpanel").getByRole("searchbox").first().fill(hema.lastName);
    await page.getByRole("button", { name: `Edit Hema ${hema.lastName}` }).click();
    const form = page.getByTestId("admin-guest-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    return form;
  };
  const save = async (form: ReturnType<typeof page.getByTestId>) => {
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(form.getByRole("status")).toHaveText(`Saved Hema ${hema.lastName}.`);
  };

  // A flight: validated, then saved for Hema and (ticked by default) Ravi; Ravi's banner goes away.
  let form = await editHema();
  await expect(form.getByTestId("guest-arrival")).toHaveAttribute("data-mode", "none");
  const alsoRavi = () => form.getByRole("group", { name: "Also for" }).getByRole("checkbox", { name: new RegExp(`^Ravi ${ravi.lastName}`) });
  await expect(alsoRavi()).toBeChecked();
  await form.getByRole("radio", { name: "Flight" }).check();
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(form.getByText("Flight number is required")).toBeVisible();
  await form.getByLabel("Flight number").fill("ek 544");
  await form.getByLabel("Lands in Chennai (IST)").fill("2026-12-08T03:05");
  await save(form);
  await banner(false);
  const ravisRow = page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: `Hema ${hema.lastName}` }).first();
  await expect(ravisRow).toContainText("EK 544 · Tue, Dec 8, 3:05 AM IST");

  // Reopened, the form shows it; switch to "Making their own way".
  form = await editHema();
  await expect(form.getByTestId("guest-arrival")).toHaveAttribute("data-mode", "flight");
  await expect(form.getByLabel("Flight number")).toHaveValue("EK 544");
  await expect(form.getByLabel("Lands in Chennai (IST)")).toHaveValue("2026-12-08T03:05");
  await form.getByRole("radio", { name: "Making their own way" }).check();
  await save(form);
  await banner(false);

  // "Not entered yet", also for Ravi, clears both: the banner is back.
  form = await editHema();
  await expect(form.getByTestId("guest-arrival")).toHaveAttribute("data-mode", "self");
  await form.getByRole("radio", { name: "Not entered yet" }).check();
  await alsoRavi().check();
  await save(form);
  await banner(true);

  // Ravi's last login shows in the list.
  await page.goto("/admin#guests");
  await page.reload();
  await page.getByRole("tabpanel").getByRole("searchbox").first().fill(ravi.lastName);
  await expect(page.getByRole("tabpanel").getByRole("listitem").filter({ hasText: `Ravi ${ravi.lastName}` }).first().getByTestId("guest-last-login")).toContainText(/ · last login \w{3} \d+, \d+:\d{2} [AP]M IST/);
  await ctx.close();
});
