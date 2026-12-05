/** Adults / kids in a party: the total rules (resolvePartyCounts), labels (plurals) and the admin form / table helpers. */
import { describe, expect, it } from "vitest";
import { partyLabel } from "@/lib/arrival";
import { buildGuestPayload, buildGuestUpsert, EMPTY_GUEST_FORM, guestToForm, partySizeFromCounts } from "@/lib/admin-forms";
import { groupByParty } from "@/lib/guest-groups";
import { guestToRow, rowToUpsert } from "@/lib/guest-table";
import { cellValue, parseGuestTsv } from "@/lib/guest-tsv";
import { DEFAULT_PARTY_COUNTS_COPY, PARTY_SIZE_MISMATCH, partyCountsLabel, resolvePartyCounts, type PartyCounts } from "@/lib/party-counts";
import type { GuestRecord } from "@/lib/types";
import ui from "../../../content/ui.json";

const none: PartyCounts = { partySize: null, partyAdults: null, partyKids: null };
const legacy: PartyCounts = { partySize: 4, partyAdults: null, partyKids: null };
const split: PartyCounts = { partySize: 4, partyAdults: 2, partyKids: 2 };

describe("resolvePartyCounts", () => {
  it("nothing given → nothing changes", () => {
    expect(resolvePartyCounts({}, split)).toEqual({ set: {} });
    expect(resolvePartyCounts({}, undefined)).toEqual({ set: {} });
  });

  it("adults + kids set the total", () => {
    expect(resolvePartyCounts({ partyAdults: 2, partyKids: 2 }, none)).toEqual({ set: { partyAdults: 2, partyKids: 2, partySize: 4 } });
    expect(resolvePartyCounts({ partyAdults: 2, partyKids: 2 }, undefined)).toEqual({ set: { partyAdults: 2, partyKids: 2, partySize: 4 } });
    // A consistent partySize is fine.
    expect(resolvePartyCounts({ partyAdults: 3, partyKids: 1, partySize: 4 }, legacy)).toEqual({ set: { partyAdults: 3, partyKids: 1, partySize: 4 } });
  });

  it("kids default to 0 when only adults are given (and none are stored)", () => {
    expect(resolvePartyCounts({ partyAdults: 2 }, none)).toEqual({ set: { partyAdults: 2, partyKids: 0, partySize: 2 } });
    expect(resolvePartyCounts({ partyAdults: 3 }, legacy)).toEqual({ set: { partyAdults: 3, partyKids: 0, partySize: 3 } });
  });

  it("an omitted side keeps its stored value", () => {
    expect(resolvePartyCounts({ partyAdults: 3 }, split)).toEqual({ set: { partyAdults: 3, partyKids: 2, partySize: 5 } });
    expect(resolvePartyCounts({ partyKids: 0 }, split)).toEqual({ set: { partyAdults: 2, partyKids: 0, partySize: 2 } });
  });

  it("kids alone need adults (given or stored)", () => {
    expect(resolvePartyCounts({ partyKids: 2 }, legacy)).toEqual({ errors: { partyAdults: expect.stringMatching(/adults is required/) } });
    expect(resolvePartyCounts({ partyKids: 2 }, undefined)).toHaveProperty("errors.partyAdults");
  });

  it("null on one side next to a number counts as 0", () => {
    expect(resolvePartyCounts({ partyAdults: 2, partyKids: null }, split)).toEqual({ set: { partyAdults: 2, partyKids: 0, partySize: 2 } });
    expect(resolvePartyCounts({ partyAdults: null, partyKids: 1 }, split)).toEqual({ set: { partyAdults: 0, partyKids: 1, partySize: 1 } });
    expect(resolvePartyCounts({ partyAdults: null, partyKids: 0 }, split)).toEqual({ errors: { partyKids: expect.stringMatching(/at least 1/) } });
  });

  it("partySize that doesn't add up is an error on partySize", () => {
    expect(resolvePartyCounts({ partyAdults: 2, partyKids: 2, partySize: 5 }, none)).toEqual({ errors: { partySize: PARTY_SIZE_MISMATCH } });
    expect(resolvePartyCounts({ partyAdults: 2, partySize: 4 }, none)).toEqual({ errors: { partySize: "Party size must equal adults + kids" } });
    expect(resolvePartyCounts({ partyAdults: 2, partyKids: 2, partySize: null }, none)).toEqual({ errors: { partySize: PARTY_SIZE_MISMATCH } });
  });

  it("the total must be 1–50", () => {
    expect(resolvePartyCounts({ partyAdults: 0, partyKids: 0 }, none)).toEqual({ errors: { partyAdults: expect.stringMatching(/at least 1/) } });
    expect(resolvePartyCounts({ partyAdults: 30, partyKids: 30 }, none)).toEqual({ errors: { partyAdults: expect.stringMatching(/at most 50/) } });
  });

  it("partySize alone keeps a split that still adds up, clears one that doesn't", () => {
    expect(resolvePartyCounts({ partySize: 4 }, split)).toEqual({ set: { partySize: 4 } });
    expect(resolvePartyCounts({ partySize: 5 }, split)).toEqual({ set: { partySize: 5, partyAdults: null, partyKids: null } });
    expect(resolvePartyCounts({ partySize: null }, split)).toEqual({ set: { partySize: null, partyAdults: null, partyKids: null } });
    // No split stored: just the total (legacy behaviour).
    expect(resolvePartyCounts({ partySize: 3 }, legacy)).toEqual({ set: { partySize: 3, partyAdults: null, partyKids: null } });
  });

  it("null clears the split; the total stays unless given", () => {
    expect(resolvePartyCounts({ partyAdults: null, partyKids: null }, split)).toEqual({ set: { partyAdults: null, partyKids: null, partySize: 4 } });
    expect(resolvePartyCounts({ partyAdults: null }, split)).toEqual({ set: { partyAdults: null, partyKids: null, partySize: 4 } });
    expect(resolvePartyCounts({ partyKids: null, partySize: 6 }, split)).toEqual({ set: { partyAdults: null, partyKids: null, partySize: 6 } });
  });
});

describe("partyCountsLabel / partyLabel", () => {
  it("uses singular and plural forms and leaves out a zero side", () => {
    expect(partyCountsLabel(2, 2)).toBe("2 adults, 2 kids");
    expect(partyCountsLabel(1, 1)).toBe("1 adult, 1 kid");
    expect(partyCountsLabel(1, 3)).toBe("1 adult, 3 kids");
    expect(partyCountsLabel(3, 0)).toBe("3 adults");
    expect(partyCountsLabel(0, 1)).toBe("1 kid");
    expect(partyCountsLabel(null, null)).toBeNull();
  });

  it("takes its copy from content/ui.json (accommodation)", () => {
    expect(DEFAULT_PARTY_COUNTS_COPY).toEqual({
      partyAdult: ui.accommodation.partyAdult,
      partyAdults: ui.accommodation.partyAdults,
      partyKid: ui.accommodation.partyKid,
      partyKids: ui.accommodation.partyKids,
      partySplit: ui.accommodation.partySplit,
    });
    const copy = { partyAdult: "1 grown-up", partyAdults: "{n} grown-ups", partyKid: "1 child", partyKids: "{n} children", partySplit: "{adults} + {kids}" };
    expect(partyCountsLabel(2, 1, copy)).toBe("2 grown-ups + 1 child");
  });

  it("appends the split to the party line only when it is known", () => {
    expect(partyLabel("The Sharma family", 4, { adults: 2, kids: 2 })).toBe("The Sharma family · 4 people · 2 adults, 2 kids");
    expect(partyLabel(null, 1, { adults: 1, kids: 0 })).toBe("1 person · 1 adult");
    // Unknown split: today's line, unchanged.
    expect(partyLabel("The Sharma family", 4, { adults: null, kids: null })).toBe("The Sharma family · 4 people");
    expect(partyLabel("The Sharma family", 4)).toBe("The Sharma family · 4 people");
  });
});

const guest = (over: Partial<GuestRecord> = {}): GuestRecord => ({
  id: "g1",
  firstName: "Asha",
  lastName: "Raman",
  role: "guest",
  invitations: [],
  partyName: "The Ramans",
  partySize: 4,
  partyAdults: 2,
  partyKids: 2,
  accommodation: { hotelName: null, stayingOnProperty: true, roomNumber: null, roommates: null, checkIn: null, checkOut: null, extraBed: false, notes: null },
  arrival: null,
  arrivalSelfArranged: false,
  phone: "+919840012345",
  createdAt: "2026-11-01T00:00:00Z",
  lastLoginAt: null,
  pushSubscriptions: 0,
  ...over,
});

describe("admin guest form", () => {
  const filled = { ...EMPTY_GUEST_FORM, firstName: "Asha", lastName: "Raman", phone: "+91 98400 12345" };

  it("keeps Number of people = adults + kids while typing", () => {
    expect(partySizeFromCounts({ partySize: "", partyAdults: "2", partyKids: "" })).toBe("2");
    expect(partySizeFromCounts({ partySize: "2", partyAdults: "2", partyKids: "2" })).toBe("4");
    expect(partySizeFromCounts({ partySize: "4", partyAdults: "", partyKids: "" })).toBe("4");
    expect(partySizeFromCounts({ partySize: "4", partyAdults: "two", partyKids: "1" })).toBe("4");
    expect(partySizeFromCounts({ partySize: "4", partyAdults: "0", partyKids: "0" })).toBe("4");
  });

  it("sends adults / kids (blank side = 0) with the total", () => {
    expect(buildGuestPayload({ ...filled, partyAdults: "2", partyKids: "2" }).payload).toMatchObject({ partySize: 4, partyAdults: 2, partyKids: 2 });
    expect(buildGuestPayload({ ...filled, partyAdults: "2", partySize: "2" }).payload).toMatchObject({ partySize: 2, partyAdults: 2, partyKids: 0 });
    expect(buildGuestPayload({ ...filled, partySize: "3" }).payload).toMatchObject({ partySize: 3, partyAdults: null, partyKids: null });
    expect(buildGuestUpsert({ ...filled, partyAdults: "2", partyKids: "2" }).item).toMatchObject({ partySize: 4, partyAdults: 2, partyKids: 2 });
  });

  it("validates the counts and the total", () => {
    expect(buildGuestPayload({ ...filled, partyAdults: "2", partyKids: "2", partySize: "5" }).errors).toEqual({ partySize: PARTY_SIZE_MISMATCH });
    expect(buildGuestPayload({ ...filled, partyAdults: "-1" }).errors.partyAdults).toMatch(/whole number from 0/);
    expect(buildGuestPayload({ ...filled, partyKids: "1.5", partyAdults: "1" }).errors.partyKids).toMatch(/whole number from 0/);
    expect(buildGuestPayload({ ...filled, partyAdults: "0", partyKids: "0" }).errors.partyAdults).toMatch(/at least 1/);
    expect(buildGuestPayload({ ...filled, partyAdults: "40", partyKids: "20" }).errors.partyAdults).toMatch(/at most 50/);
  });

  it("editing sends only the counts that changed; clearing both sends null", () => {
    const g = guest();
    const original = { id: g.id, values: guestToForm(g) };
    expect(original.values).toMatchObject({ partySize: "4", partyAdults: "2", partyKids: "2" });
    expect(buildGuestUpsert({ ...original.values, partyAdults: "3", partySize: "5" }, original).item).toEqual({ id: "g1", partyAdults: 3, partySize: 5 });
    expect(buildGuestUpsert({ ...original.values, partyAdults: "", partyKids: "" }, original).item).toEqual({ id: "g1", partyAdults: null, partyKids: null });
  });
});

describe("guest table and spreadsheet", () => {
  it("parses partyAdults / partyKids as whole numbers (typos sent as typed)", () => {
    expect(cellValue("partyAdults", "2")).toBe(2);
    expect(cellValue("partyKids", "0")).toBe(0);
    expect(cellValue("partyKids", "two")).toBe("two");
    expect(cellValue("partyAdults", "-")).toBeNull();
    const r = parseGuestTsv("lastName\tphone\tparty_adults\tparty kids\nRaman\t1234\t2\t1");
    expect(r.guests).toEqual([{ lastName: "Raman", phone: "1234", partyAdults: 2, partyKids: 1 }]);
  });

  it("loads the split into its cells and sends only changed cells", () => {
    const row = guestToRow(guest(), "Asia/Kolkata");
    expect(row.cells).toMatchObject({ partySize: "4", partyAdults: "2", partyKids: "2" });
    expect(rowToUpsert({ ...row, cells: { ...row.cells, partyKids: "1" } })).toEqual({ id: "g1", partyAdults: 2, partyKids: 1 });
    expect(guestToRow(guest({ partyAdults: null, partyKids: null }), "Asia/Kolkata").cells).toMatchObject({ partyAdults: "4", partyKids: "0" }) // size only → shown as adults;
  });
});

describe("By party", () => {
  it("shows each member's adults / kids (distinct) next to the size", () => {
    const groups = groupByParty(
      [guest(), guest({ id: "g2", firstName: "Ravi" }), guest({ id: "g3", firstName: "Solo", partyName: null, partySize: 1, partyAdults: null, partyKids: null })],
      "Asia/Kolkata",
    );
    const ramans = groups.find((g) => g.partyName === "The Ramans")!;
    expect(ramans.declaredSizes).toEqual([4]);
    expect(ramans.declaredSplits).toEqual(["2 adults, 2 kids"]);
    expect(ramans.sizeMismatch).toBe(true); // 2 on the list vs. party size 4, as before
    expect(groups.find((g) => g.partyName === null)!.declaredSplits).toEqual([]);
  });
});
