/**
 * Admin → Guests → "Add guests (table)": type guests into the spreadsheet-like table, preview (dry run), save, and
 * check the result through the admin API. Errors are attached to the exact cell. Runs on iphone / android / desktop.
 */
import { expect, loginViaApi, phoneEnding, test, uid, VENUE } from "./support/fixtures";

interface ApiGuest {
  id: string;
  firstName: string;
  lastName: string;
  invitations: string[];
  partyName: string | null;
  partySize: number | null;
  accommodation: { hotelName: string | null; stayingOnProperty: boolean; roomNumber: string | null; checkIn: string | null; checkOut: string | null; extraBed: boolean };
  arrival: { flightNumber: string; arrivalAt: string } | null;
}

test.describe("admin guest table (UI)", () => {
    // Types ~20 cells across two rows: ~30 s on real WebKit (iPhone) even when healthy, close to the 45 s default.
    test.slow();
  test("add two guests by typing into the table → preview → save → saved exactly (API)", async ({ page, admin }) => {
    const last = `Tbl${uid()}`;
    const party = `The ${last} family`;
    const phone1 = phoneEnding("2468");
    const phone2 = phoneEnding("1357");
    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    const table = page.getByTestId("admin-guest-table");
    await expect(table).toHaveAttribute("data-hydrated", "true");
    const cell = (row: number, label: string) => table.getByLabel(`Row ${row} · ${label}`, { exact: true });

    await cell(1, "First name").fill("Meera");
    await cell(1, "Last name").fill(last);
    await cell(1, "Phone").fill(phone1);
    await cell(1, "Invitation").fill("Mehendi; marriage");
    await cell(1, "Hotel").fill(VENUE);
    await cell(1, "At the resort").check();
    await cell(1, "Room").fill("118");
    await cell(1, "Check-in").fill("2026-12-08");
    await cell(1, "Check-out").fill("2026-12-11");
    await cell(1, "Party").fill(party);
    await expect(table.getByTestId("guest-table-row").first().getByTestId("party-hint")).toHaveAttribute("data-kind", "new");
    await cell(1, "People in party").fill("2");
    await cell(1, "Extra bed").check();
    await cell(1, "Arrival flight").fill("ek 544");
    await cell(1, "Lands (IST)").fill("2026-12-08T03:35");

    // Row 2: a copy of row 1 (same party, hotel, dates, flight) with its own name and phone.
    await table.getByRole("button", { name: "Duplicate row 1" }).click();
    await expect(cell(2, "Last name")).toHaveValue(last);
    await cell(2, "First name").fill("Arjun");
    await cell(2, "Phone").fill(phone2);
    await cell(2, "Extra bed").uncheck();

    await table.getByRole("button", { name: "Preview changes" }).click();
    await expect(table.getByTestId("guest-preview-summary")).toContainText("2 new · 0 to update · 0 unchanged · 0 with errors");
    const rows = table.getByTestId("guest-table-row");
    await expect(rows.nth(0)).toHaveAttribute("data-status", "create");
    await expect(rows.nth(1)).toHaveAttribute("data-status", "create");
    await expect(rows.nth(0).getByTestId("guest-row-status")).toHaveText("New");
    // The preview saved nothing.
    const before = (await (await admin.get("/api/admin/guests")).json()) as { guests: ApiGuest[] };
    expect(before.guests.filter((g) => g.lastName === last)).toHaveLength(0);

    // Changing a cell drops the preview; preview again.
    await cell(2, "Room").fill("119");
    await expect(table.getByTestId("guest-preview-summary")).toHaveCount(0);
    await expect(table.getByRole("button", { name: /^Save/ })).toHaveCount(0);
    await table.getByRole("button", { name: "Preview changes" }).click();
    await expect(table.getByTestId("guest-preview-summary")).toContainText("2 new");

    await table.getByRole("button", { name: "Save 2 guests" }).click();
    await expect(table.getByRole("status")).toHaveText("Saved: 2 added · 0 updated · 0 unchanged.");
    await expect(cell(1, "Last name")).toHaveValue("");

    const res = await admin.get("/api/admin/guests");
    expect(res.status()).toBe(200);
    const saved = ((await res.json()) as { guests: ApiGuest[] }).guests.filter((g) => g.lastName === last);
    const meera = saved.find((g) => g.firstName === "Meera")!;
    const arjun = saved.find((g) => g.firstName === "Arjun")!;
    expect(saved).toHaveLength(2);
    expect(meera.invitations).toEqual(["mehendi", "marriage"]);
    expect(arjun.invitations).toEqual(["mehendi", "marriage"]); // duplicated row
    expect(meera.partyName).toBe(party);
    expect(meera.partySize).toBe(2);
    expect(meera.accommodation).toMatchObject({ hotelName: VENUE, stayingOnProperty: true, roomNumber: "118", checkIn: "2026-12-08", checkOut: "2026-12-11", extraBed: true });
    // 03:35 IST on Dec 8 = 22:05 UTC on Dec 7.
    expect(meera.arrival).toMatchObject({ flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z" });
    expect(arjun.partyName).toBe(party);
    expect(arjun.accommodation).toMatchObject({ roomNumber: "119", extraBed: false, stayingOnProperty: true });

    // The guest list shows them once the page refreshed.
    await page.getByPlaceholder("Search guests").fill(last);
    await expect(page.getByRole("button", { name: `Edit Meera ${last}` })).toBeVisible();
  });

  test("a bad cell is outlined with its message; Save stays blocked until it is fixed; no page overflow", async ({ page }) => {
    const last = `Tbl${uid()}`;
    await loginViaApi(page, "Admin");
    await page.goto("/admin#guests");
    const table = page.getByTestId("admin-guest-table");
    await expect(table).toHaveAttribute("data-hydrated", "true");
    const cell = (row: number, label: string) => table.getByLabel(`Row ${row} · ${label}`, { exact: true });

    await cell(1, "First name").fill("Good");
    await cell(1, "Last name").fill(last);
    await cell(1, "Phone").fill(phoneEnding("1111"));
    // Row 2 via the keyboard: Enter moves down the column.
    await cell(1, "Last name").press("Enter");
    await expect(cell(2, "Last name")).toBeFocused();
    await page.keyboard.type(`${last}b`);
    await cell(2, "First name").fill("Bad");
    await cell(2, "Phone").fill("12");
    await cell(2, "People in party").fill("99");
    await cell(2, "Invitation").fill("mehendi, family");

    await table.getByRole("button", { name: "Preview changes" }).click();
    await expect(table.getByTestId("guest-preview-summary")).toContainText("1 new · 0 to update · 0 unchanged · 1 with errors");
    const bad = table.getByTestId("guest-table-row").nth(1);
    await expect(bad).toHaveAttribute("data-status", "error");
    await expect(bad.locator('td[data-field="phone"]')).toHaveAttribute("data-error", "true");
    await expect(bad.locator('td[data-field="partySize"]')).toHaveAttribute("data-error", "true");
    // An invitation that isn't on the list (content/invitations.json) is an error on its cell, with the valid keys.
    await expect(bad.locator('td[data-field="invitations"]')).toHaveAttribute("data-error", "true");
    await expect(table.getByTestId("guest-table-errors")).toContainText("Unknown invitation “family”. Use one of: all, marriage");
    await expect(cell(2, "Phone")).toHaveAttribute("aria-invalid", "true");
    await expect(bad.locator('td[data-field="firstName"]')).not.toHaveAttribute("data-error", "true");
    await expect(table.getByTestId("guest-table-errors")).toContainText("Row 2 · Phone");
    await expect(table.getByRole("button", { name: "Save 1 guest" })).toBeDisabled();

    // Nothing overflows the page at phone width: the table scrolls inside its own box.
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await cell(2, "Phone").fill(phoneEnding("2222"));
    await cell(2, "People in party").fill("2");
    await cell(2, "Invitation").fill("mehendi");
    await expect(cell(2, "Phone")).not.toHaveAttribute("aria-invalid", "true");
    await table.getByRole("button", { name: "Preview changes" }).click();
    await expect(table.getByTestId("guest-preview-summary")).toContainText("2 new · 0 to update · 0 unchanged · 0 with errors");
    await expect(table.getByRole("button", { name: "Save 2 guests" })).toBeEnabled();
  });
});
