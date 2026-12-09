import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "./support/fixtures";

/**
 * Treasure hunt. The hunt (its codes and open switch) is shared by every test and device project running at once, so
 * each test only makes sure there are at least 3 codes and the hunt is open, plays with its own new guest, and never
 * assumes the total. Closed / finished / races / notifications: tests/integration/api/hunt.test.ts.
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
    await expect(page.getByTestId("hunt-outcome")).toHaveAttribute("data-outcome", "started");
    await expect(page).toHaveURL(/\/hunt$/);
    await expect(board.getByTestId("hunt-progress")).toContainText(/1 of \d+ found/);
    await expect(board.getByTestId("hunt-clue")).toContainText(CLUE);
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);

    // Out of order: keep looking, nothing changes.
    await page.goto(codes[2]);
    await expect(page.getByTestId("hunt-outcome")).toHaveAttribute("data-outcome", "out-of-order");
    await expect(page.getByTestId("hunt-outcome")).toHaveText("This is not the right answer. Keep looking!");
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");

    // The next code moves them on.
    await page.goto(codes[1]);
    await expect(page.getByTestId("hunt-outcome")).toHaveText("You found code 2! On to the next one.");
    await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "2");
    await expect(board.getByTestId("hunt-progress")).toContainText(/2 of \d+ found/);
    await expect(board.getByTestId("hunt-percent")).toContainText(/\d+% complete/);

    // Now playing: "Treasure hunt" is in the menu.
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
    const list = (await (await admin.get("/api/admin/signup-codes")).json()) as { codes: { id: string; code: string }[] };
    let code = list.codes.find((c) => c.code === "E2EHUNT");
    if (!code) {
      const made = await admin.post("/api/admin/signup-codes", { data: { label: "Treasure hunt", invitations: ["reception"], code: "E2EHUNT" } });
      code = made.ok() ? (await made.json()).code : ((await (await admin.get("/api/admin/signup-codes")).json()) as typeof list).codes.find((c) => c.code === "E2EHUNT");
    }
    expect((await admin.patch("/api/admin/hunt", { data: { signupCodeId: code!.id } })).status()).toBe(200);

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

    await expect(page.getByTestId("hunt-outcome")).toHaveAttribute("data-outcome", "started");
    await expect(page).toHaveURL(/\/hunt$/);
  });

  test("a guest who hasn't started has no hunt in the menu", async ({ page, makeGuest, admin }) => {
    await setUpHunt(admin);
    const guest = await makeGuest();
    const res = await page.request.post("/api/auth/login", { data: { lastName: guest.lastName, phoneLast4: guest.last4 } });
    expect(res.status()).toBe(200);
    await page.goto("/");
    await page.getByTestId("menu-button").click();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: /Schedule/ })).toBeVisible();
    await expect(page.getByTestId("menu-panel").getByRole("link", { name: /Treasure hunt/ })).toHaveCount(0);
    await page.goto("/hunt");
    await expect(page.getByTestId("hunt-not-started")).toBeVisible();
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
});
