import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./support/fixtures";

/**
 * Treasure hunt. The hunt (its codes and open switch) is shared by every test and device project running at once, so
 * each test only makes sure there are at least 3 codes and the hunt is open, plays with its own new guest, and never
 * assumes the total. One test (iPhone only) clicks the Open switch off and on, so a scan landing in that moment can
 * read "closed": `outcome()` then scans the code again (scanning is idempotent). Finished / races / notifications:
 * tests/integration/api/hunt.test.ts.
 */
const CLUE = "Where the waves meet the sand";

async function setUpHunt(admin: APIRequestContext) {
  let res = await admin.get("/api/admin/hunt");
  expect(res.status()).toBe(200);
  let hunt = (await res.json()) as { steps: { id: string; token: string; position: number }[] };
  if (hunt.steps.length < 3) {
    res = await admin.post("/api/admin/hunt/steps", { data: { count: 3 } });
    expect(res.status(), await res.text()).toBe(201);
    hunt = await res.json();
  }
  expect((await admin.patch("/api/admin/hunt", { data: { open: true } })).status()).toBe(200);
  expect((await admin.patch(`/api/admin/hunt/steps/${hunt.steps[0].id}`, { data: { question: CLUE } })).status()).toBe(200);
  return hunt.steps.map((s) => `/hunt/${s.token}`);
}

/** The scan's outcome on `path`'s page, scanning again if it landed while another test had the hunt closed. */
async function outcome(page: Page, path: string): Promise<string> {
  const banner = page.getByTestId("hunt-outcome");
  for (let i = 0; ; i++) {
    await expect(page.getByTestId("hunt-board")).toHaveAttribute("aria-busy", "false");
    const closed = (await page.getByTestId("hunt-closed").count()) > 0;
    if (!closed || i === 5) return (await banner.count()) ? ((await banner.getAttribute("data-outcome")) ?? "") : "";
    await page.waitForTimeout(1000);
    await page.goto(path);
  }
}

async function ensureSignupCode(admin: APIRequestContext): Promise<string> {
  type Codes = { codes: { id: string; code: string }[] };
  const find = async () => ((await (await admin.get("/api/admin/signup-codes")).json()) as Codes).codes.find((c) => c.code === "E2EHUNT");
  if (!(await find())) await admin.post("/api/admin/signup-codes", { data: { label: "Treasure hunt", invitations: ["reception"], code: "E2EHUNT" } });
  return (await find())!.id;
}

test.describe("treasure hunt", () => {
  test("scan signed out → sign in → back to the code; only the next code in order counts", async ({ page, admin, makeGuest }) => {
    const codes = await setUpHunt(admin);
    const guest = await makeGuest({ firstName: "Hunter" });

    // A signed-out scan of the starting code: the sign-in page says it's the treasure hunt.
    await page.goto(codes[0]);
    await expect(page).toHaveURL(/\/login\?next=%2Fhunt%2F/);
    await expect(page.getByRole("heading", { name: "Sign in to play" })).toBeVisible();
    await expect(page.getByTestId("login-hunt")).toBeVisible();
    await page.getByLabel("Last name").fill(guest.lastName);
    await page.getByLabel("Last 4 digits of your phone").fill(guest.last4);
    await page.getByRole("button", { name: "Enter" }).click();

    // Back on the code: started; the address becomes /hunt so a reload doesn't scan again.
    const board = page.getByTestId("hunt-board");
    expect(await outcome(page, codes[0])).toBe("started");
    await expect(page).toHaveURL(/\/hunt$/);
    await expect(board.getByTestId("hunt-progress")).toContainText(/1 of \d+ found/);
    await expect(board.getByTestId("hunt-clue")).toContainText(CLUE);
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Out of order: keep looking, nothing changes.
    await page.goto(codes[2]);
    expect(await outcome(page, codes[2])).toBe("out-of-order");
    await expect(page.getByTestId("hunt-outcome")).toHaveText("This is not the right answer. Keep looking!");
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");

    // The next code moves them on.
    await page.goto(codes[1]);
    expect(await outcome(page, codes[1])).toBe("advanced");
    await expect(page.getByTestId("hunt-outcome")).toHaveText("You found code 2! On to the next one.");
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    await expect(board.getByTestId("hunt-progress")).toContainText(/2 of \d+ found/);
    await expect(board.getByTestId("hunt-percent")).toContainText(/\d+% complete/);

    // The leaderboard marks their own row (first name + initials only).
    const me = board.getByTestId("hunt-leaderboard").locator('[data-testid="hunt-leader"][data-you="true"]');
    await expect(me).toContainText(`Hunter ${guest.lastName.charAt(0).toUpperCase()}`);
    await expect(me).toContainText(/2 of \d+ found/);
    await expect(me).not.toContainText(guest.lastName);

    // "Treasure hunt" in the menu goes back to their board.
    await page.getByTestId("menu-button").click();
    await page.getByTestId("menu-panel").getByRole("link", { name: /Treasure hunt/ }).click();
    await expect(page).toHaveURL(/\/hunt$/);
    await expect(page.getByTestId("hunt-outcome")).toHaveCount(0);
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
  });

  test("not on the guest list: sign up from the scanned code, answer the welcome questions, land back on the code", async ({ page, admin }, testInfo) => {
    test.slow();
    const codes = await setUpHunt(admin);
    // The hunt's sign-up code (shared; every run points the hunt at the same one).
    expect((await admin.patch("/api/admin/hunt", { data: { signupCodeId: await ensureSignupCode(admin) } })).status()).toBe(200);

    await page.goto(codes[0]);
    const signup = page.getByTestId("login-hunt-signup");
    await expect(signup).toContainText("Not on the guest list yet?");
    await signup.getByRole("link", { name: "Sign up to play" }).click();
    await expect(page).toHaveURL(/\/join\?code=E2EHUNT&next=%2Fhunt%2F/);
    const join = page.getByTestId("join-form");
    await expect(join).toHaveAttribute("data-hydrated", "true");
    await expect(join.getByLabel("Sign-up code")).toHaveValue("E2EHUNT");
    const id = `${Date.now()}${Math.floor(Math.random() * 1e4)}`;
    await join.getByLabel("First name").fill("Seeker");
    await join.getByLabel("Last name", { exact: true }).fill(`Zz${id}`);
    await join.getByLabel("Phone number").fill(`+91 97${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`);
    await join.getByLabel("Name your party").fill(`The Seekers ${id}`);
    await join.getByRole("button", { name: "Join the guest list" }).click();
    await expect(page).toHaveURL(/\/welcome\?next=%2Fhunt%2F/);

    const welcome = page.getByTestId("welcome");
    await expect(welcome).toHaveAttribute("data-hydrated", "true");
    await welcome.getByTestId("party-stay").selectOption("none");
    for (const step of ["attending", "needsTransport", "arrival", "party", "notifications"]) {
      await welcome.getByRole("button", { name: "Next" }).click();
      await expect(welcome).toHaveAttribute("data-step", step);
      if (step === "needsTransport") await welcome.getByLabel("No").check();
    }
    const notify = welcome.getByTestId("welcome-notify");
    if (testInfo.project.name === "iphone") await notify.getByRole("button", { name: "I'll do it later" }).click();
    else await notify.getByRole("button", { name: "No thanks" }).click();

    expect(await outcome(page, codes[0])).toBe("started");
    await expect(page).toHaveURL(/\/hunt$/);
  });

  test("a guest who hasn't started still has the hunt in the menu, with the leaderboard", async ({ page, makeGuest, admin }) => {
    await setUpHunt(admin);
    const guest = await makeGuest();
    const res = await page.request.post("/api/auth/login", { data: { lastName: guest.lastName, phoneLast4: guest.last4 } });
    expect(res.status()).toBe(200);
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: /Schedule/ })).toBeVisible();
    await page.getByTestId("menu-panel").getByRole("link", { name: /Treasure hunt/ }).click();
    await expect(page).toHaveURL(/\/hunt$/);
    await expect(page.getByTestId("hunt-not-started").or(page.getByTestId("hunt-closed"))).toBeVisible();
    await expect(page.getByTestId("hunt-leaderboard")).toBeVisible();
    await expect(page.getByTestId("hunt-leaderboard").locator('[data-you="true"]')).toHaveCount(0);
  });

  test("Admin → Hunt shows each code's QR and clue; Print codes has one page per code", async ({ page, admin }) => {
    const codes = await setUpHunt(admin);
    const res = await page.request.post("/api/auth/login", { data: { lastName: "Admin", phoneLast4: "0000" } });
    expect(res.status()).toBe(200);
    await page.goto("/admin#hunt");
    const tab = page.getByTestId("hunt-admin");
    await expect(tab).toBeVisible();
    await expect(tab.getByTestId("hunt-open")).toBeChecked();
    const first = tab.locator('[data-testid="hunt-step"][data-position="1"]');
    await expect(first.getByTestId("hunt-question")).toHaveValue(CLUE);
    await expect(first.getByTestId("hunt-qr").locator("svg")).toBeVisible();
    expect(await tab.getByTestId("hunt-step").count()).toBeGreaterThanOrEqual(codes.length);

    await page.goto("/hunt-codes");
    const sheets = page.getByTestId("hunt-print-sheet");
    expect(await sheets.count()).toBeGreaterThanOrEqual(codes.length);
    await expect(sheets.first().getByRole("heading", { name: "Treasure hunt" })).toBeVisible();
    await expect(sheets.first().getByTestId("hunt-print-number")).toHaveText("1");
    await expect(sheets.first().getByTestId("hunt-qr").locator("svg")).toBeVisible();
  });

  test("Admin → Hunt controls work by clicking: Open switch, sign-up code, Make codes, Save clue (each saved)", async ({ page, admin }, testInfo) => {
    // The Open switch is shared by every running test: flip it on one device only (the others' scans retry if closed).
    // iPhone: on CI that project is real WebKit (Safari), where most guests and admins will use it.
    test.skip(testInfo.project.name !== "iphone", "toggles the shared hunt; runs on one project");
    await setUpHunt(admin);
    await ensureSignupCode(admin);
    expect((await page.request.post("/api/auth/login", { data: { lastName: "Admin", phoneLast4: "0000" } })).status()).toBe(200);
    await page.goto("/admin#hunt");
    const tab = page.getByTestId("hunt-admin");
    const open = tab.getByTestId("hunt-open");
    await expect(open).toBeChecked();

    // Open switch: off, saved (survives a reload), back on.
    await open.click();
    await expect(open).not.toBeChecked();
    await expect(tab).toContainText("Closed: guests see");
    await expect(tab.getByTestId("hunt-error")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("hunt-open")).not.toBeChecked();
    await page.getByTestId("hunt-open").click();
    await expect(page.getByTestId("hunt-open")).toBeChecked();
    await page.reload();
    await expect(page.getByTestId("hunt-open")).toBeChecked();

    // Sign-up code dropdown: pick one, saved; back to none.
    const select = page.getByTestId("hunt-signup-code");
    await select.selectOption({ label: "E2EHUNT · Treasure hunt" });
    await expect(page.getByTestId("hunt-error")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("hunt-signup-code").locator("option:checked")).toHaveText("E2EHUNT · Treasure hunt");
    await page.getByTestId("hunt-signup-code").selectOption("");
    await page.reload();
    await expect(page.getByTestId("hunt-signup-code")).toHaveValue("");

    // Make codes: one more code at the end, with a QR.
    const before = await page.getByTestId("hunt-step").count();
    await page.getByTestId("hunt-add-count").fill("1");
    await page.getByTestId("hunt-add").click();
    await expect(page.getByTestId("hunt-step")).toHaveCount(before + 1);
    await expect(page.getByTestId("hunt-error")).toHaveCount(0);
    const last = page.locator(`[data-testid="hunt-step"][data-position="${before + 1}"]`);
    await expect(last.getByTestId("hunt-qr").locator("svg")).toBeVisible();

    // Save clue on it, saved.
    await last.getByTestId("hunt-question").fill("Under the banyan tree");
    await last.getByTestId("hunt-question-save").click();
    await expect(last.getByTestId("hunt-question-save")).toBeDisabled();
    await page.reload();
    await expect(page.locator(`[data-testid="hunt-step"][data-position="${before + 1}"]`).getByTestId("hunt-question")).toHaveValue("Under the banyan tree");

    // Delete it again (last code, nobody has found it).
    page.once("dialog", (d) => d.accept());
    await page.locator(`[data-testid="hunt-step"][data-position="${before + 1}"]`).getByTestId("hunt-step-delete").click();
    await expect(page.getByTestId("hunt-step")).toHaveCount(before);
  });

  test.describe("a failed save", () => {
    // page.route can't see requests that go through the service worker on WebKit (see menu.spec.ts).
    test.use({ serviceWorkers: "block" });
    test("Admin → Hunt shows the server's error next to the control that failed", async ({ page }) => {
      expect((await page.request.post("/api/auth/login", { data: { lastName: "Admin", phoneLast4: "0000" } })).status()).toBe(200);
      await page.goto("/admin#hunt");
      await page.route("**/api/admin/hunt", (route) =>
        route.request().method() === "PATCH" ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Something went wrong" }) }) : route.continue(),
      );
      const was = await page.getByTestId("hunt-open").isChecked();
      await page.getByTestId("hunt-open").click();
      const err = page.locator('section[aria-labelledby="hunt-settings-title"]').getByTestId("hunt-error");
      await expect(err).toHaveText("Something went wrong");
      // The switch goes back to what's saved.
      await expect(page.getByTestId("hunt-open")).toBeChecked({ checked: was });
    });
  });
});
