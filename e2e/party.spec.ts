import { E2E_GUEST_INVITATIONS, expect, loginViaApi, test, uid } from "./support/fixtures";

/**
 * "Your party" (/party): a guest answers for another member (staying at / events / transport), adds a child without a
 * phone, corrects their name and removes them; on "Your profile" (/profile) gives a leave-by time and return flight
 * for themself and Ravi. The answers show in Admin → Directory (columns, totals, By departure / By transport, the
 * "Needs transport back" filter).
 */
test.describe("your party", () => {
  test("answer for a member, add / rename / remove a child; Directory shows the answers", async ({ page, makeGuest }) => {
    test.slow();
    const id = uid();
    const party = `The Party family ${id}`;
    const asha = await makeGuest({ firstName: "Asha", partyName: party, invitations: E2E_GUEST_INVITATIONS });
    const ravi = await makeGuest({ firstName: "Ravi", lastName: asha.lastName, partyName: party, invitations: E2E_GUEST_INVITATIONS });

    await loginViaApi(page, asha.lastName, asha.last4);
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /^Your party/ }).click();
    await expect(page).toHaveURL(/\/party$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your party" })).toBeVisible();
    const manager = page.getByTestId("party-manager");
    await expect(manager).toHaveAttribute("data-hydrated", "true");

    const members = manager.getByTestId("party-member");
    await expect(members).toHaveCount(2);
    await expect(members.first()).toContainText(`Asha ${asha.lastName}`);
    await expect(members.first()).toHaveAttribute("data-you", "true");
    await expect(members.first().getByTestId("party-stay")).toHaveValue("resort");

    // Answer for Ravi: not at a hotel, coming to the first event, needs transport.
    const raviCard = members.filter({ hasText: `Ravi ${ravi.lastName}` });
    const raviId = await raviCard.getAttribute("data-guest-id");
    await raviCard.getByTestId("party-stay").selectOption("none");
    const firstEvent = raviCard.getByTestId("party-events").getByRole("checkbox").first();
    const eventTitle = (await raviCard.getByTestId("party-events").locator("label").first().innerText()).trim();
    await firstEvent.check();
    await raviCard.getByTestId("party-transport").getByLabel("No").check();
    await raviCard.getByTestId("party-return-transport").getByLabel("Yes").check();
    await raviCard.getByRole("button", { name: "Save" }).click();
    await expect(raviCard.getByTestId("party-member-status")).toHaveText("Saved. We've let Ravi know.");
    await expect(raviCard.getByRole("button", { name: "Save" })).toBeDisabled();

    // Add a child without a phone, correct their name, remove them.
    const add = manager.getByTestId("party-add");
    await add.getByLabel("First name").fill("Baby");
    await add.getByLabel("Last name").fill(asha.lastName);
    await add.getByLabel("This is a child").check();
    // Their details: "Same as Asha" for every question, ticked; no forms until one is unticked.
    const same = add.getByTestId("party-add-same");
    await expect(same).toHaveCount(4);
    await expect(same.filter({ hasText: "Staying at" })).toContainText("Same as Asha");
    for (const box of await same.getByRole("checkbox").all()) await expect(box).toBeChecked();
    await expect(add.getByTestId("party-add-question")).toHaveCount(0);
    // Untick transport, then staying: both forms open, one under the other in question order.
    await same.filter({ hasText: "We need transport getting there" }).getByRole("checkbox").uncheck();
    await same.filter({ hasText: "Staying at" }).getByRole("checkbox").uncheck();
    await expect(add.getByTestId("party-add-question")).toHaveCount(2);
    await expect(add.getByTestId("party-add-question").first()).toHaveAttribute("data-question", "stay");
    await expect(add.getByTestId("party-add-question").nth(1)).toHaveAttribute("data-question", "needsTransport");
    await add.getByTestId("party-add-question").first().getByTestId("party-stay").selectOption("none");
    await add.getByTestId("party-add-question").nth(1).getByLabel("Yes").check();
    await add.getByRole("button", { name: "Add to my party" }).click();
    await expect(add.getByTestId("party-add-status")).toHaveText(`Baby ${asha.lastName} is now in your party.`);
    await expect(members).toHaveCount(3);
    const baby = members.filter({ hasText: `Baby ${asha.lastName}` });
    await expect(baby).toContainText("Kid");
    await expect(baby).toContainText("No login");
    // What the form showed is what was saved: their own stay + transport, Asha's events (same invitations).
    await expect(baby.getByTestId("party-stay")).toHaveValue("none");
    await expect(baby.getByTestId("party-transport").getByLabel("Yes")).toBeChecked();
    const ashaEvents = await members.first().getByTestId("party-events").getByRole("checkbox").count();
    await expect(baby.getByTestId("party-events").getByRole("checkbox")).toHaveCount(ashaEvents);
    await baby.getByRole("button", { name: "Edit name" }).click();
    await baby.getByLabel("First name").fill("Bindu");
    await baby.getByRole("button", { name: "Save name" }).click();
    const bindu = members.filter({ hasText: `Bindu ${asha.lastName}` });
    await expect(bindu).toHaveCount(1);
    page.once("dialog", (d) => void d.accept());
    await bindu.getByRole("button", { name: "Remove from my party" }).click();
    await expect(members).toHaveCount(2);
    // No sideways scrolling at phone width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // A fresh load shows the saved answers.
    await page.reload();
    const again = page.getByTestId("party-member").filter({ hasText: `Ravi ${ravi.lastName}` });
    await expect(again.getByTestId("party-stay")).toHaveValue("none");
    await expect(again.getByTestId("party-events").getByRole("checkbox").first()).toBeChecked();
    await expect(again.getByTestId("party-transport").getByLabel("No")).toBeChecked();
    await expect(again.getByTestId("party-return-transport").getByLabel("Yes")).toBeChecked();

    // Your profile: heading back — leave by 7:00 AM and a return flight, for Asha and Ravi.
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /^Your profile/ }).click();
    await expect(page).toHaveURL(/\/profile$/);
    await expect(page.getByRole("heading", { level: 1, name: "Your profile" })).toBeVisible();
    const profile = page.getByTestId("profile");
    await expect(profile).toHaveAttribute("data-hydrated", "true");
    await expect(profile.getByTestId("party-member")).toHaveAttribute("data-you", "true");
    await expect(profile.getByTestId("arrival-details")).toBeVisible();
    const dep = profile.getByTestId("departure-details");
    await dep.getByLabel("Leaving on").fill("2026-12-11");
    await dep.getByLabel("Leave by (IST)").fill("07:00");
    await dep.getByLabel("Return flight (optional)").fill("EK 545");
    await dep.getByLabel("Flight date").fill("2026-12-11");
    await dep.getByLabel("Departs (IST)").fill("10:15");
    const whoFor = dep.getByTestId("departure-who-for");
    await expect(whoFor.getByRole("checkbox")).toHaveCount(2);
    for (const box of await whoFor.getByRole("checkbox").all()) await expect(box).toBeChecked();
    await dep.getByRole("button", { name: "Save" }).click();
    await expect(dep.getByTestId("departure-status")).toHaveText("Saved.");
    await expect(dep.getByTestId("departure-summary")).toContainText("Flight EK 545");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Admin → Directory: Ravi's answers in the new columns.
    await loginViaApi(page, "Admin");
    await page.goto("/admin#directory");
    const dir = page.getByTestId("guest-directory");
    await dir.getByRole("searchbox", { name: "Search the directory" }).fill(id);
    const row = dir.locator(`[data-testid="directory-row"][data-guest-id="${raviId}"]`);
    await expect(row.getByTestId("directory-events")).toHaveText(eventTitle);
    await expect(row.getByTestId("directory-transport")).toHaveText("There: no · Back: yes");
    await expect(row.getByTestId("directory-departure")).toHaveText("Leave by Fri, Dec 11, 7:00 AM IST · EK 545 departs 10:15 AM");
    await expect(row).toContainText("Not staying at a hotel");
    await expect(dir.getByTestId("directory-totals-return-transport")).toContainText("Heading back 1");
    // By departure: Asha and Ravi under the 7 AM hour.
    await dir.getByRole("button", { name: "By departure" }).click();
    const morning = dir.locator('[data-testid="directory-group"][data-group="Fri, Dec 11 · 7 AM – 8 AM IST"]');
    await expect(morning.getByTestId("directory-row")).toHaveCount(2);
    // By transport: Ravi under "Heading back only"; "Needs transport back" leaves just him.
    await dir.getByRole("button", { name: "By transport" }).click();
    await expect(dir.locator('[data-testid="directory-group"][data-group="Heading back only"]').locator(`[data-guest-id="${raviId}"]`)).toHaveCount(1);
    await dir.getByTestId("directory-back-only").check();
    await expect(dir.getByTestId("directory-count")).toHaveAttribute("data-count", "1");
  });
});
