import { defineConfig, devices } from "@playwright/test";
import { E2E_ENV, E2E_GUEST_INVITATIONS } from "./e2e/support/env";

/**
 * E2E: one production build served by `next start` on a dedicated port, backed by a freshly wiped + seeded
 * PGlite directory (see e2e/start-server.mjs). Three device projects run every spec.
 *
 *   PW_WEBKIT=1      run the iPhone project on real WebKit (CI). Locally only Chromium is installed, so by
 *                    default the iPhone project is Chromium with the iPhone 14 viewport / UA / touch / isMobile.
 *   E2E_SKIP_BUILD=1 reuse the existing .next build.
 *
 * Chromium projects use `channel: "chromium"` (the full browser in new headless mode): the old headless shell
 * reports Notification.permission === "denied" even after grantPermissions(), unlike real Chrome.
 */
const PORT = Number(process.env.E2E_PORT ?? 3400);
const baseURL = `http://localhost:${PORT}`;
const useWebKit = process.env.PW_WEBKIT === "1";

const iPhone = devices["iPhone 14"];

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL,
    trace: "off",
    screenshot: "only-on-failure",
    timezoneId: "America/Los_Angeles",
    locale: "en-US",
    // globals.css sets `html { scroll-behavior: smooth }` (off under prefers-reduced-motion). WebKit honours it for
    // Playwright's own scroll-into-view and focus scrolling, so the page is still moving when the click lands:
    // mousedown and mouseup hit different elements, no `click` fires, and e.g. "Create event" silently does
    // nothing (CI, iphone on WebKit). Reduced motion makes every scroll instant; the site already supports it.
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "iphone",
      use: useWebKit
        ? { ...iPhone }
        : {
            // Same viewport / UA / touch / DPR as iPhone 14, but on the locally available Chromium.
            ...iPhone,
            browserName: "chromium",
            defaultBrowserType: "chromium",
            channel: "chromium",
          },
    },
    { name: "android", use: { ...devices["Pixel 7"], channel: "chromium" } },
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel: "chromium" } },
  ],
  webServer: {
    command: "node e2e/start-server.mjs",
    url: `${baseURL}/login`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...E2E_ENV,
      E2E_PORT: String(PORT),
      PGLITE_DIR: ".data/e2e",
      E2E_TIME_OVERRIDE: "1",
      NEXT_TELEMETRY_DISABLED: "1",
      // The shared Guest test account's invitations (see e2e/support/env.ts → invitation isolation).
      SEED_GUEST_INVITATIONS: E2E_GUEST_INVITATIONS.join(","),
    },
  },
});
