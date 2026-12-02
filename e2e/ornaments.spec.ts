import type { Page } from "@playwright/test";
import { expect, loginViaApi, test } from "./support/fixtures";

/** The Seattle ↔ Chennai motif: Space Needle — wave — heart — wave — gopuram. */
async function expectCityPairWithHeart(page: Page) {
  const pair = page.getByTestId("city-pair").first();
  await pair.scrollIntoViewIfNeeded();
  await expect(pair).toBeVisible();
  for (const part of ["needle", "wave-left", "heart", "wave-right", "gopuram"]) {
    await expect(pair.locator(`[data-part="${part}"]`)).toHaveCount(1);
  }
  // The heart sits between the two wave halves, joining them (it may touch their round line caps).
  const [left, heart, right] = await Promise.all(
    ["wave-left", "heart", "wave-right"].map((p) => pair.locator(`[data-part="${p}"]`).boundingBox()),
  );
  expect(heart!.width).toBeGreaterThan(0);
  const mid = heart!.x + heart!.width / 2;
  expect(mid).toBeGreaterThan(left!.x + left!.width);
  expect(mid).toBeLessThan(right!.x);
  expect(heart!.x - (left!.x + left!.width)).toBeLessThan(4); // no visible gap
  expect(right!.x - (heart!.x + heart!.width)).toBeLessThan(4);
}

test.describe("Seattle ↔ Chennai motif", () => {
  test("login card shows the needle, wave, heart and gopuram", async ({ page }) => {
    await page.goto("/login");
    await expectCityPairWithHeart(page);
  });

  test("site footer on the home page shows the heart between the waves", async ({ page }) => {
    await loginViaApi(page, "Guest");
    await page.goto("/");
    await expectCityPairWithHeart(page);
  });
});
