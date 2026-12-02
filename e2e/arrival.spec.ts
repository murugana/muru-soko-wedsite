import { expect, loginViaApi, test, uid } from "./support/fixtures";

test.describe("party, accommodation and arrival details", () => {
  test("the accommodation card shows party, people, extra bed and check-out date + time", async ({ page, makeGuest }) => {
    const party = `The Sharma family ${uid()}`;
    const g = await makeGuest({ partyName: party, partySize: 2, extraBed: true, roomNumber: "305", checkIn: "2026-12-08", checkOut: "2026-12-11" });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const d = page.getByTestId("accommodation-details");
    await expect(d).toContainText("Party");
    await expect(d).toContainText(`${party} · 2 people`);
    await expect(d).toContainText("Extra bed");
    await expect(d.getByText("Yes", { exact: true })).toBeVisible();
    await expect(d).toContainText("Friday, December 11, 11:00 AM");
    await expect(page.getByText("original government photo ID")).toBeVisible();
    await expect(page.getByText(/Muru & Soko wedding/)).toHaveCount(0);
  });

  test("no extra bed row unless one is arranged", async ({ page, makeGuest }) => {
    const g = await makeGuest({ partySize: 1 });
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/accommodation");
    const d = page.getByTestId("accommodation-details");
    await expect(d).toContainText("1 person");
    await expect(d).not.toContainText("Extra bed");
  });

  test("home banner asks for flight details until someone in the party adds them on /travel", async ({ page, browser, baseURL, makeGuest }) => {
    const party = `The Rao family ${uid()}`;
    const first = await makeGuest({ firstName: "Anil", partyName: party, partySize: 2 });
    const second = await makeGuest({ firstName: "Bina", partyName: party.toUpperCase(), partySize: 2 });
    const other = await makeGuest({ firstName: "Chitra", partyName: `Someone else ${uid()}` });

    await loginViaApi(page, first.lastName, first.last4);
    await page.goto("/");
    const banner = page.getByTestId("arrival-banner");
    await expect(banner).toBeVisible();
    await banner.getByRole("link", { name: "Add flight details" }).click();
    await expect(page).toHaveURL(/\/travel#arrival$/);

    const card = page.getByTestId("arrival-details");
    const form = card.getByRole("form", { name: "Arrival details" });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(/^Flight number/).fill("ek 544");
    await form.getByLabel(/^Arrival date/).fill("2026-12-08");
    await form.getByLabel(/^Landing time/).fill("03:35");
    await form.getByRole("button", { name: "Save arrival details" }).click();
    await expect(form.getByRole("status")).toHaveText("Thank you! Your arrival details are saved.");
    await expect(form.getByLabel(/^Flight number/)).toHaveValue("EK 544");

    // Saved details come back after a reload (the static page loads them from the API).
    await page.reload();
    await expect(page.getByTestId("arrival-details").getByRole("form", { name: "Arrival details" })).toHaveAttribute("data-hydrated", "true");
    await expect(page.getByLabel(/^Flight number/)).toHaveValue("EK 544");
    await expect(page.getByLabel(/^Landing time/)).toHaveValue("03:35");

    await page.goto("/");
    await expect(page.getByText(`Vanakkam, ${first.firstName}`)).toBeVisible();
    await expect(page.getByTestId("arrival-banner")).toHaveCount(0);

    // Another member of the same party: no banner; /travel says who added the party's arrival.
    const ctx2 = await browser.newContext({ baseURL });
    const p2 = await ctx2.newPage();
    await loginViaApi(p2, second.lastName, second.last4);
    await p2.goto("/");
    await expect(p2.getByText(`Vanakkam, ${second.firstName}`)).toBeVisible();
    await expect(p2.getByTestId("arrival-banner")).toHaveCount(0);
    await p2.goto("/travel");
    await expect(p2.getByTestId("arrival-party-done")).toContainText(`Anil ${first.lastName} has already added your party's arrival: EK 544 · Tue, Dec 8, 3:35 AM IST`);
    await ctx2.close();

    // A guest from a different party still sees the banner.
    const ctx3 = await browser.newContext({ baseURL });
    const p3 = await ctx3.newPage();
    await loginViaApi(p3, other.lastName, other.last4);
    await p3.goto("/");
    await expect(p3.getByTestId("arrival-banner")).toBeVisible();
    await ctx3.close();
  });

  test("the arrival form validates before saving", async ({ page, makeGuest }) => {
    const g = await makeGuest();
    await loginViaApi(page, g.lastName, g.last4);
    await page.goto("/travel");
    const form = page.getByTestId("arrival-details").getByRole("form", { name: "Arrival details" });
    await expect(form).toHaveAttribute("data-hydrated", "true");
    await form.getByLabel(/^Flight number/).fill("Emirates");
    await form.getByRole("button", { name: "Save arrival details" }).click();
    await expect(form).toContainText("Please enter a flight number like EK 544.");
    await expect(form).toContainText("Please enter your arrival date.");
    await page.goto("/");
    await expect(page.getByTestId("arrival-banner")).toBeVisible();
  });

  test("admins see each guest's arrival in Admin → Guests", async ({ page, browser, baseURL, makeGuest }) => {
    const party = `The Iyer family ${uid()}`;
    const filler = await makeGuest({ firstName: "Deepa", partyName: party });
    await makeGuest({ firstName: "Esha", partyName: party, lastName: filler.lastName + "x" });
    const gctx = await browser.newContext({ baseURL });
    const res = await gctx.request.post("/api/auth/login", { data: { lastName: filler.lastName, phoneLast4: filler.last4 } });
    expect(res.status()).toBe(200);
    const put = await gctx.request.put("/api/me/arrival", { data: { flightNumber: "QR 528", arrivalAt: "2026-12-07T20:10:00.000Z" } });
    expect(put.status()).toBe(200);
    await gctx.close();

    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    await page.getByPlaceholder("Search guests").fill(filler.lastName);
    const rows = page.getByRole("listitem").filter({ has: page.getByTestId("guest-arrival") });
    await expect(rows).toHaveCount(2);
    const deepa = rows.filter({ hasText: `Deepa ${filler.lastName}` }).filter({ hasNotText: "entered by" });
    const esha = rows.filter({ hasText: "Esha" });
    await expect(deepa.getByTestId("guest-arrival")).toHaveText("Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST");
    await expect(esha.getByTestId("guest-arrival")).toHaveText(`Arrival: QR 528 · Tue, Dec 8, 1:40 AM IST (entered by Deepa ${filler.lastName})`);
    await expect(deepa).toContainText(`Party: ${party}`);
  });
});
