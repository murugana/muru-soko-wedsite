import { expect, loginViaApi, test } from "./support/fixtures";

/** Copy changes requested by the couple. */
test.describe("content copy", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaApi(page, "Guest");
  });

  test("travel: everyone flies into MAA, official e-Visa link, no Seattle routing", async ({ page }) => {
    await page.goto("/travel");
    const main = page.locator("main");
    await expect(main).toContainText("Chennai International Airport (MAA)");
    await expect(main).toContainText("OCI");
    await expect(main.getByRole("link", { name: /indianvisaonline\.gov\.in/ })).toHaveAttribute(
      "href",
      "https://indianvisaonline.gov.in/evisa/",
    );
    await expect(main).toContainText("Fortune Beach Resort, ECR Chennai");
    await expect(main).not.toContainText("SEA");
    await expect(main).not.toContainText("From Seattle");
  });

  test("packing: no shoes-off line", async ({ page }) => {
    await page.goto("/packing");
    await expect(page.getByRole("heading", { level: 2, name: "Practical" })).toBeVisible();
    await expect(page.locator("main")).not.toContainText(/shoes come off/i);
  });

  test("activities: Team US, frisbee, soccer, yard games, no kolam", async ({ page }) => {
    await page.goto("/activities");
    const main = page.locator("main");
    await expect(main).toContainText("Team US vs. Team India");
    for (const name of ["Frisbee", "Soccer", "Yard games"]) {
      await expect(main.getByRole("heading", { level: 2, name })).toBeVisible();
    }
    await expect(main).toContainText(/cornhole/i);
    await expect(main).not.toContainText(/kolam/i);
    await expect(main).not.toContainText("Team Seattle");
  });

  test('no page shows "Fortune ECR"', async ({ page }) => {
    for (const p of ["/", "/travel", "/accommodation", "/packing", "/activities", "/gifts", "/transport"]) {
      await page.goto(p);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("body"), p).not.toContainText("Fortune ECR");
    }
  });
});
