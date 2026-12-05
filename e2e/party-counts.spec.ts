/**
 * Adults / kids in a party: the admin adds a guest with 2 adults + 2 kids through the guest form (Number of people
 * fills in as 4), the Guests list and By party card show the split, and the guest's /accommodation party row reads
 * "… · 4 people · 2 adults, 2 kids". Runs on iphone / android / desktop.
 */
import { expect, loginViaApi, phoneEnding, test, uid } from "./support/fixtures";

test.describe("party adults and kids", () => {
  test("admin adds a guest with 2 adults + 2 kids → admin views and the guest's Accommodation show the split", async ({ page, admin }) => {
    test.slow(); // types many fields (WebKit in CI is much slower)
    const party = `The Kids family ${uid()}`;
    const last = `Kidsparty${uid()}`;

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    const form = page.getByRole("form", { name: "Add guest", exact: true });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel("First name").fill("Meera");
    await form.getByLabel("Last name").fill(last);
    await form.getByLabel(/^Phone/).fill(phoneEnding("4242"));
    await form.getByRole("combobox", { name: /^Party name/ }).fill(party);
    await form.getByLabel("Adults in the party").fill("2");
    await form.getByLabel("Kids in the party").fill("2");
    await expect(form.getByLabel("Number of people in the party")).toHaveValue("4");
    await form.getByLabel("Staying at the resort").check(); // new guests start without a stay
    await form.getByRole("button", { name: "Add guest" }).click();
    await expect(form.getByRole("status")).toHaveText(`Added Meera ${last}.`);

    // Saved through the upsert procedure: the total and the split.
    const list = await admin.get("/api/admin/guests");
    const saved = ((await list.json()).guests as { lastName: string; partySize: number; partyAdults: number; partyKids: number }[]).find((g) => g.lastName === last);
    expect(saved).toMatchObject({ partySize: 4, partyAdults: 2, partyKids: 2 });

    // Admin Guests list (after the refresh) and the By party card.
    await page.getByPlaceholder("Search guests").fill(last);
    await expect(page.getByText(`Party: ${party} · 4 people · 2 adults, 2 kids`)).toBeVisible();
    await page.getByRole("button", { name: "By party" }).click();
    const card = page.getByTestId("party-group").filter({ hasText: party });
    await expect(card.getByTestId("party-size")).toContainText("1 on the list · party size 4 (2 adults, 2 kids)");

    // The guest sees it on /accommodation.
    await page.context().clearCookies();
    await loginViaApi(page, last, "4242");
    await page.goto("/accommodation");
    const details = page.getByTestId("accommodation-details");
    await expect(details).toContainText(`${party} · 4 people · 2 adults, 2 kids`);
    // No horizontal overflow at phone width with the longer line.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("a guest whose split is unknown keeps today's party line", async ({ page, makeGuest }) => {
    const party = `The Size family ${uid()}`;
    const g = await makeGuest({ firstName: "Sita", partyName: party, partySize: 3 });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const details = page.getByTestId("accommodation-details");
    await expect(details).toContainText(`${party} · 3 people`);
    await expect(details).not.toContainText("adult");
  });
});
