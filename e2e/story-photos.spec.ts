import type { Locator, Page } from "@playwright/test";
import { expect, loginViaApi, test, trackErrors } from "./support/fixtures";
import fs from "node:fs";
import path from "node:path";

const ui = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content/ui.json"), "utf8")) as typeof import("../content/ui.json");

/**
 * Home page "From our travels": the arch-cropped thumbnails open a lightbox with the whole photo (object-fit:
 * contain, inside the viewport), closed with Esc / the close button / a tap beside the photo, with ←/→, buttons and
 * swipes between the three photos.
 */
const photos = ui.storyPhotos;
const lightbox = (page: Page) => page.getByTestId("photo-lightbox");
const thumb = (page: Page, i: number) => page.getByRole("button", { name: `View photo: ${photos[i].alt}` });

/** The full photo is loaded, not cropped, and fits the viewport. */
async function expectWholePhoto(page: Page, img: Locator, i: number) {
  await expect(img).toHaveAttribute("alt", photos[i].alt);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
  const m = await img.evaluate((el: HTMLImageElement) => {
    const r = el.getBoundingClientRect();
    const scale = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
    return {
      fit: getComputedStyle(el).objectFit,
      natural: el.naturalWidth / el.naturalHeight,
      shown: { w: el.naturalWidth * scale, h: el.naturalHeight * scale },
      box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom },
      vw: document.documentElement.clientWidth,
      vh: window.innerHeight,
    };
  });
  expect(m.fit).toBe("contain");
  // public/images: Taj Mahal / Maui are 1500×2000 portrait, the trail photo is 2000×1503 landscape.
  expect(m.natural).toBeCloseTo(photos[i].src.includes("trail") ? 2000 / 1503 : 1500 / 2000, 2);
  expect(m.box.left).toBeGreaterThanOrEqual(0);
  expect(m.box.top).toBeGreaterThanOrEqual(0);
  expect(m.box.right).toBeLessThanOrEqual(m.vw + 0.5);
  expect(m.box.bottom).toBeLessThanOrEqual(m.vh + 0.5);
  // A real, sizeable picture (not a sliver).
  expect(Math.max(m.shown.w / m.vw, m.shown.h / m.vh)).toBeGreaterThan(0.6);
}

test.describe("home: story photos lightbox", () => {
  test.beforeEach(async ({ page }) => {
    await loginViaApi(page, "Guest");
  });

  test("thumbnails keep the arch crop; tapping one opens the whole photo; Esc closes and returns focus", async ({ page }) => {
    const errors = trackErrors(page);
    await page.goto("/");
    const t = thumb(page, 1);
    await t.scrollIntoViewIfNeeded();
    await expect(t).toBeVisible();
    expect(await t.locator("img").evaluate((el) => getComputedStyle(el).objectFit)).toBe("cover");
    await t.click();

    const box = lightbox(page);
    await expect(box).toBeVisible();
    await expect(box).toHaveAttribute("aria-modal", "true");
    await expect(box).toContainText(photos[1].caption);
    await expect(box.getByRole("button", { name: "Close photo" })).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");
    await expectWholePhoto(page, box.getByTestId("photo-lightbox-image"), 1);

    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await expect(t).toBeFocused();
    expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
    expect(errors).toEqual([]);
  });

  test("navigates with arrows, buttons and swipes (wrapping); the close button closes", async ({ page }) => {
    await page.goto("/");
    await thumb(page, 0).scrollIntoViewIfNeeded();
    await thumb(page, 0).click();
    const box = lightbox(page);
    const img = box.getByTestId("photo-lightbox-image");
    await expect(box).toHaveAttribute("data-index", "0");
    await expectWholePhoto(page, img, 0);

    await page.keyboard.press("ArrowRight");
    await expect(box).toHaveAttribute("data-index", "1");
    await expect(box).toContainText(photos[1].caption);
    await box.getByRole("button", { name: "Next photo" }).click();
    await expect(box).toHaveAttribute("data-index", "2");
    await expectWholePhoto(page, img, 2);
    await box.getByRole("button", { name: "Next photo" }).click();
    await expect(box).toHaveAttribute("data-index", "0"); // wraps
    await page.keyboard.press("ArrowLeft");
    await expect(box).toHaveAttribute("data-index", "2");

    // Swipe (touch pointer): left → next, right → previous.
    const stage = box.getByTestId("photo-lightbox-stage");
    const sb = (await stage.boundingBox())!;
    const y = sb.y + sb.height / 2;
    const swipe = async (fromX: number, toX: number) => {
      const common = { pointerId: 7, pointerType: "touch", isPrimary: true, bubbles: true, clientY: y };
      await stage.dispatchEvent("pointerdown", { ...common, clientX: fromX });
      await stage.dispatchEvent("pointerup", { ...common, clientX: toX });
    };
    await swipe(sb.x + sb.width * 0.8, sb.x + sb.width * 0.2);
    await expect(box).toHaveAttribute("data-index", "0");
    await swipe(sb.x + sb.width * 0.2, sb.x + sb.width * 0.8);
    await expect(box).toHaveAttribute("data-index", "2");
    await expect(box).toBeVisible();

    await box.getByRole("button", { name: "Close photo" }).click();
    await expect(box).toHaveCount(0);
    await expect(thumb(page, 0)).toBeFocused();
  });

  test("a tap beside the photo closes it; a tap on the photo doesn't; no horizontal overflow at 390px", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await thumb(page, 0).scrollIntoViewIfNeeded();
    await thumb(page, 0).click(); // landscape trail photo: letter-boxed on a phone
    const box = lightbox(page);
    const img = box.getByTestId("photo-lightbox-image");
    await expectWholePhoto(page, img, 0);
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);

    const { content, free } = await img.evaluate((el: HTMLImageElement) => {
      const r = el.getBoundingClientRect();
      const scale = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
      const w = el.naturalWidth * scale;
      const h = el.naturalHeight * scale;
      const x = r.left + (r.width - w) / 2;
      const yTop = r.top + (r.height - h) / 2;
      const content = { x: x + w / 2, y: yTop + h / 2 };
      // A point in the letterbox (above the photo) or pillarbox (left of it).
      const free = yTop - r.top > 12 ? { x: r.left + r.width / 2, y: r.top + (yTop - r.top) / 2 } : { x: r.left + (x - r.left) / 2, y: r.top + r.height / 2 };
      return { content, free };
    });
    await page.mouse.click(content.x, content.y);
    await expect(box).toBeVisible();
    await page.mouse.click(free.x, free.y);
    await expect(box).toHaveCount(0);
  });
});
