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

  test("guests at an off-site hotel see where the events are, shuttles / Uber and directions", async ({ page, admin, makeGuest }) => {
    const name = `Palm Court ${uid()}`;
    const res = await admin.post("/api/admin/hotels", {
      data: { name, venueTravel: "3 km away, about 7–10 minutes depending on traffic", venueDirectionsUrl: "https://maps.app.goo.gl/e2eDirections" },
    });
    expect(res.status(), await res.text()).toBe(201);
    const g = await makeGuest({ hotelName: name, stayingOnProperty: false });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const v = page.getByTestId("venue-travel");
    await expect(v.getByRole("heading", { name: "Getting to the venue" })).toBeVisible();
    await expect(v).toContainText("All the events are at Fortune Beach Resort, ECR Chennai.");
    await expect(v).toContainText("You can also book an Uber — 3 km away, about 7–10 minutes depending on traffic.");
    await expect(v.getByRole("link", { name: "Directions to Fortune Beach Resort, ECR Chennai" })).toHaveAttribute("href", "https://maps.app.goo.gl/e2eDirections");
  });

  test("guests staying on property don't get the getting-to-the-venue section", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/accommodation");
    await expect(page.getByTestId("accommodation-details")).toBeVisible();
    await expect(page.getByTestId("venue-travel")).toHaveCount(0);
  });

  test("the resort's details show for guests staying on property", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/accommodation");
    await expect(page.getByTestId("hotel-details")).toContainText("Uthandi");
    await expect(page.getByRole("link", { name: "Open in Google Maps" })).toHaveAttribute("href", /google\.com\/maps/);
  });

  test("a guest with no hotel stay: no check-in / check-out on the timeline, and no accommodation registered", async ({ page, makeGuest }) => {
    // Dates alone (no hotel, no room) don't make a stay.
    const g = await makeGuest({ firstName: "Rahul", hotelName: null, stayingOnProperty: false, checkIn: "2026-12-09", checkOut: "2026-12-11" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByTestId("stay-card")).toHaveCount(0);
    await page.goto("/accommodation");
    await expect(page.getByTestId("no-stay")).toHaveText("You don't have any accommodation registered with us.");
    await expect(page.getByTestId("hotel-details")).toHaveCount(0);
  });

  test("a guest at the resort with dates sees check-in and check-out on the timeline", async ({ page, makeGuest }) => {
    const g = await makeGuest({ stayingOnProperty: true, checkIn: "2026-12-09", checkOut: "2026-12-11" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/");
    await expect(page.getByTestId("stay-card")).toHaveCount(2);
  });
});
