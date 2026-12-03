import {
  addressedTo,
  compareNotifications,
  decodeCursor,
  encodeCursor,
  mergeNotifications,
  nameList,
  NOTIFICATION_PAGE_SIZE,
  notificationQueryString,
  parseNotificationQuery,
} from "@/lib/notification-feed";
import { matchGuests } from "@/components/admin/NotificationBrowser";

const ID = "0b9f6a7e-1c2d-4e5f-8a9b-0c1d2e3f4a5b";

describe("notification cursor", () => {
  it("round-trips sentAt (to the microsecond) and id, url-safe", () => {
    const c = { sentAt: "2026-12-02T10:15:00.123456Z", id: ID };
    const s = encodeCursor(c);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(s)).toEqual(c);
    expect(decodeCursor(encodeCursor({ sentAt: "2026-12-02T10:15:00Z", id: ID.toUpperCase() }))).toEqual({ sentAt: "2026-12-02T10:15:00Z", id: ID });
  });

  it("rejects anything that isn't a cursor we issued", () => {
    const b64 = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    for (const bad of [
      null,
      "",
      "not base64!",
      b64("2026-12-02T10:15:00Z"), // no id
      b64(`2026-12-02 10:15|${ID}`), // not ISO UTC
      b64(`2026-13-45T99:99:99Z|${ID}`), // not a date
      b64("2026-12-02T10:15:00Z|not-a-uuid"),
      b64(`2026-12-02T10:15:00Z|${ID}|extra`),
      b64(`2026-12-02T10:15:00.1234567Z|${ID}`), // > microseconds
      "A".repeat(201),
    ]) {
      expect(decodeCursor(bad), String(bad)).toBeNull();
    }
  });
});

describe("parseNotificationQuery (filter mapping)", () => {
  const q = (s: string, admin = false) => parseNotificationQuery(new URLSearchParams(s), { allowFilters: admin });
  const cursor = encodeCursor({ sentAt: "2026-12-02T10:15:00.5Z", id: ID });

  it("defaults: first page of 30, no filters", () => {
    expect(q("")).toEqual({ ok: true, query: { before: null, limit: NOTIFICATION_PAGE_SIZE, kind: null, guestId: null } });
    expect(q("before=&kind=&guestId=", true)).toEqual({ ok: true, query: { before: null, limit: 30, kind: null, guestId: null } });
  });

  it("maps before / limit / kind / guestId", () => {
    expect(q(`before=${cursor}&limit=5&kind=arrival-reminder&guestId=${ID.toUpperCase()}`, true)).toEqual({
      ok: true,
      query: { before: { sentAt: "2026-12-02T10:15:00.5Z", id: ID }, limit: 5, kind: "arrival-reminder", guestId: ID },
    });
  });

  it("guests can't filter: kind / guestId are ignored without allowFilters", () => {
    expect(q(`kind=broadcast&guestId=${ID}`)).toEqual({ ok: true, query: { before: null, limit: 30, kind: null, guestId: null } });
  });

  it("reports each bad value", () => {
    expect(q("before=xyz&limit=0&kind=spam&guestId=42", true)).toEqual({
      ok: false,
      issues: {
        before: expect.stringMatching(/cursor/),
        limit: expect.stringMatching(/1 to 100/),
        kind: expect.stringMatching(/Unknown kind “spam”/),
        guestId: expect.stringMatching(/uuid/),
      },
    });
    expect(q("limit=101").ok).toBe(false);
    expect(q("limit=2.5").ok).toBe(false);
  });

  it("builds the query string back (empty values left out)", () => {
    expect(notificationQueryString({})).toBe("");
    expect(notificationQueryString({ guestId: ID, kind: "", before: cursor })).toBe(`?guestId=${ID}&before=${cursor}`);
  });
});

describe("ordering and merging pages", () => {
  const n = (id: string, sentAt: string) => ({ id, sentAt });
  it("newest first, ties by id descending", () => {
    const list = [n("a", "2026-12-01T00:00:00.000Z"), n("c", "2026-12-02T00:00:00.000Z"), n("b", "2026-12-02T00:00:00.000Z")];
    expect([...list].sort(compareNotifications).map((x) => x.id)).toEqual(["c", "b", "a"]);
  });

  it("merge keeps every item once, newest first; a refreshed first page doesn't drop loaded older pages", () => {
    const shown = [n("3", "2026-12-03T00:00:00.000Z"), n("2", "2026-12-02T00:00:00.000Z"), n("1", "2026-12-01T00:00:00.000Z")];
    const refreshed = [n("4", "2026-12-04T00:00:00.000Z"), n("3", "2026-12-03T00:00:00.000Z")];
    expect(mergeNotifications(shown, refreshed).map((x) => x.id)).toEqual(["4", "3", "2", "1"]);
    expect(mergeNotifications([], shown)).toEqual(shown);
  });
});

describe("addressedTo", () => {
  const base = { kind: "broadcast" as const, audience: [] as string[], recipientGuestIds: [] as string[], recipientNames: [] as string[] };
  it("names targeted recipients (arrival reminder / arrival update)", () => {
    expect(addressedTo({ ...base, kind: "arrival-reminder", recipientGuestIds: ["a", "b"], recipientNames: ["Ana Ray", "Ben Cole"] })).toBe("To: Ana Ray, Ben Cole");
    expect(nameList(["A", "B", "C", "D", "E", "F"])).toBe("A, B, C, D and 2 more");
  });
  it("old rows without an audience went to everyone", () => {
    expect(addressedTo(base)).toBe("To: Everyone (before invitations)");
  });
  it("broadcasts list their invitations; event notifications say they follow the event", () => {
    expect(addressedTo({ ...base, audience: ["mehendi", "none"] })).toBe("To: Mehendi, No invitation set");
    expect(addressedTo({ ...base, kind: "reminder", audience: ["marriage"] })).toBe("To: guests invited to the event (Wedding + reception)");
  });
});

describe("matchGuests (admin guest picker)", () => {
  const guests = [
    { id: "1", firstName: "Priya", lastName: "Sharma", partyName: "The Sharma family", role: "guest" as const },
    { id: "2", firstName: "Ram", lastName: "Sharma", partyName: "The Sharma family", role: "guest" as const },
    { id: "3", firstName: "Olga", lastName: "Other", partyName: null, role: "admin" as const },
  ];
  it("matches every word against name + party, case-insensitively", () => {
    expect(matchGuests(guests, "sharma").map((g) => g.id)).toEqual(["1", "2"]);
    expect(matchGuests(guests, "pri SHAR").map((g) => g.id)).toEqual(["1"]);
    expect(matchGuests(guests, "family ram").map((g) => g.id)).toEqual(["2"]);
    expect(matchGuests(guests, "  ")).toEqual([]);
    expect(matchGuests(guests, "sharma", 1)).toHaveLength(1);
  });
});
