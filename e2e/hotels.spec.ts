import { expect, loginViaApi, test, uid } from "./support/fixtures";

test.describe("hotels", () => {
  test("admin adds a hotel in the Hotels tab; a guest staying there sees its address and map link", async ({ page, browser, baseURL, makeGuest }) => {
    const id = uid();
    const name = `Harbour Lodge ${id}`;
    const newAddress = `14 Harbour Road ${id}, Chennai`;
    await loginViaApi(page, "Admin");
    await page.goto("/admin#hotels");
    const form = page.getByTestId("admin-hotel-form");
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel("Name").fill(name);
    await form.getByLabel("Address").fill("12 Harbour Road, Chennai");
    await form.getByLabel("Latitude").fill("12.7924, 80.2408");
    await form.getByRole("button", { name: "Add hotel" }).click();
    await expect(form.getByRole("status")).toHaveText(`Added ${name}.`);
    await expect(page.getByRole("button", { name: `Edit ${name}` })).toBeVisible();

    // Guest imported with a differently-cased hotel name is linked to that hotel.
    const g = await makeGuest({ hotelName: name.toUpperCase(), stayingOnProperty: false, roomNumber: "12" });
    const ctx = await browser.newContext({ baseURL });
    const gp = await ctx.newPage();
    await loginViaApi(gp, g.lastName, g.last4);
    await gp.goto("/accommodation");
    const d = gp.getByTestId("accommodation-details");
    await expect(d.getByRole("heading", { name })).toBeVisible();
    await expect(gp.getByTestId("hotel-details")).toContainText("12 Harbour Road, Chennai");
    await expect(gp.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/search/?api=1&query=12.7924,80.2408",
    );

    // Admin edits the address → the guest sees it on the next visit.
    await page.getByRole("button", { name: `Edit ${name}` }).click();
    const edit = page.getByTestId("admin-hotel-form");
    await expect(edit).toHaveAttribute("aria-label", `Edit ${name}`);
    await edit.getByLabel("Address").fill(newAddress);
    await edit.getByRole("button", { name: "Save hotel" }).click();
    await expect(page.getByRole("listitem").filter({ hasText: name })).toContainText(newAddress);
    await gp.reload();
    await expect(gp.getByTestId("hotel-details")).toContainText(newAddress);
    await ctx.close();
  });

  test("the resort's details show for guests staying on property", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/accommodation");
    await expect(page.getByTestId("hotel-details")).toContainText("East Coast Road");
    await expect(page.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /maps\.google\.com/);
  });
});
