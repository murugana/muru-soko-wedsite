import {
  arrivalNotice,
  arrivalStateOf,
  arrivalSummary,
  formatNoticeTime,
  formatSavedAt,
  memberArrivalNotice,
  noticeGuestLabel,
  sameArrivalState,
  type ArrivalState,
} from "@/lib/arrival-summary";
import type { ArrivalResponse } from "@/lib/types";
import ui from "../../../content/ui.json";

const TZ = "Asia/Kolkata";
const COPY = ui.arrival;
const EK = { flightNumber: "EK 544", arrivalAt: "2026-12-07T22:05:00.000Z", updatedAt: "2026-12-02T04:45:00.000Z" };
const me = { guestId: "me", firstName: "Priya", lastName: "Sharma" };
const self = { ...me, you: true, kid: false, by: null };
const res = (r: Omit<ArrivalResponse, "members">): ArrivalResponse => ({ ...r, members: [{ ...self, arrival: r.arrival, selfArranged: r.selfArranged }] });

describe("arrivalSummary", () => {
  it("is null while nothing is entered (→ the empty form)", () => {
    expect(arrivalSummary(res({ arrival: null, selfArranged: false, party: { partyName: null, filled: false, filledBy: null } }), TZ, COPY)).toBeNull();
  });

  it("the guest's own flight: flight + landing time in IST, added by whom and when", () => {
    const data = res({ arrival: EK, selfArranged: false, party: { partyName: "S", filled: true, filledBy: { ...me, arrival: EK, selfArranged: false, updatedAt: EK.updatedAt } } });
    expect(arrivalSummary(data, TZ, COPY)).toEqual({
      by: "you",
      kind: "flight",
      text: "EK 544 · Tue, Dec 8, 3:35 AM IST",
      byline: "Added by Priya Sharma · Wed, Dec 2, 10:15 AM IST",
    });
  });

  it("without a saved time the byline has just the name", () => {
    const a = { ...EK, updatedAt: null };
    const data = res({ arrival: a, selfArranged: false, party: { partyName: null, filled: true, filledBy: { ...me, arrival: a, selfArranged: false } } });
    expect(arrivalSummary(data, TZ, COPY)?.byline).toBe("Added by Priya Sharma");
  });

  it("own way (own answer), and an answer another party member gave for the guest", () => {
    const own = res({ arrival: null, selfArranged: true, party: { partyName: null, filled: true, filledBy: { ...me, arrival: null, selfArranged: true, updatedAt: EK.updatedAt } } });
    expect(arrivalSummary(own, TZ, COPY)).toEqual({ by: "you", kind: "self", text: COPY.selfArranged, byline: "Added by Priya Sharma · Wed, Dec 2, 10:15 AM IST" });
    const other = { guestId: "g2", firstName: "Ravi", lastName: "Sharma" };
    const byFlight = res({ arrival: EK, selfArranged: false, party: { partyName: "S", filled: true, filledBy: { ...other, arrival: EK, selfArranged: false } } });
    expect(arrivalSummary(byFlight, TZ, COPY)).toEqual({ by: "party", kind: "flight", text: "Ravi Sharma added your arrival: EK 544 · Tue, Dec 8, 3:35 AM IST.", byline: null });
    const bySelf = res({ arrival: null, selfArranged: true, party: { partyName: "S", filled: true, filledBy: { ...other, arrival: null, selfArranged: true } } });
    expect(arrivalSummary(bySelf, TZ, COPY)).toMatchObject({ by: "party", kind: "self", text: "Ravi Sharma told us you'll make your own way to the venue." });
  });

  it("formats saved times in the wedding zone", () => {
    expect(formatSavedAt("2026-12-02T04:45:00.000Z", TZ)).toBe("Wed, Dec 2, 10:15 AM IST");
  });
});

describe("arrival-update notification text", () => {
  const priya = { firstName: "Priya", lastName: "Sharma", partyName: "The Sharma family", partySize: 4 };
  const flight = (flightNumber: string, arrivalAt: string) => ({ kind: "flight" as const, flightNumber, arrivalAt });
  const none = { kind: "none" as const };
  const self = { kind: "self" as const };

  it("labels the guest with party name and size when known", () => {
    expect(noticeGuestLabel(priya, COPY)).toBe("Priya Sharma (The Sharma family, party of 4)");
    expect(noticeGuestLabel({ ...priya, partySize: null }, COPY)).toBe("Priya Sharma (The Sharma family)");
    expect(noticeGuestLabel({ ...priya, partyName: "  ", partySize: 2 }, COPY)).toBe("Priya Sharma (party of 2)");
    expect(noticeGuestLabel({ ...priya, partyName: null, partySize: null }, COPY)).toBe("Priya Sharma");
  });

  it("formats the landing time compactly in IST", () => {
    expect(formatNoticeTime("2026-12-07T22:05:00.000Z", TZ)).toBe("Tue 8 Dec 3:35 AM IST");
  });

  it("first flight, changed flight, own way, cleared", () => {
    const n = (before: Parameters<typeof arrivalNotice>[0]["before"], after: Parameters<typeof arrivalNotice>[0]["after"]) =>
      arrivalNotice({ guest: priya, before, after, timeZone: TZ, copy: COPY });
    expect(n(none, flight("EK 544", "2026-12-07T22:05:00.000Z"))).toEqual({
      title: "Arrival: Priya Sharma (The Sharma family, party of 4)",
      body: "EK 544, Tue 8 Dec 3:35 AM IST",
    });
    expect(n(flight("EK 544", "2026-12-07T22:05:00.000Z"), flight("EK 546", "2026-12-08T10:00:00.000Z"))?.body).toBe(
      "Changed to EK 546, Tue 8 Dec 3:30 PM IST (was EK 544, Tue 8 Dec 3:35 AM IST)",
    );
    expect(n(self, flight("EK 544", "2026-12-07T22:05:00.000Z"))?.body).toBe("Changed to EK 544, Tue 8 Dec 3:35 AM IST (was making their own way)");
    expect(n(none, self)?.body).toBe("Will make their own way to the venue");
    expect(n(flight("EK 544", "2026-12-07T22:05:00.000Z"), self)?.body).toBe("Will make their own way to the venue");
    expect(n(self, none)?.body).toBe("Cleared their arrival details");
    expect(n(flight("EK 544", "2026-12-07T22:05:00.000Z"), none)?.body).toBe("Cleared their arrival details");
  });

  it("nothing changed → no notification", () => {
    expect(arrivalNotice({ guest: priya, before: self, after: self, timeZone: TZ, copy: COPY })).toBeNull();
    expect(arrivalNotice({ guest: priya, before: none, after: none, timeZone: TZ, copy: COPY })).toBeNull();
    const a = arrivalStateOf({ arrival: EK, selfArranged: false });
    const b = arrivalStateOf({ arrival: { ...EK, arrivalAt: "2026-12-07T22:05:00Z", updatedAt: "later" }, selfArranged: false });
    expect(sameArrivalState(a, b)).toBe(true);
    expect(arrivalNotice({ guest: priya, before: a, after: b, timeZone: TZ, copy: COPY })).toBeNull();
  });

  it("arrivalStateOf: a flight wins over 'own way'", () => {
    expect(arrivalStateOf({ arrival: EK, selfArranged: true })).toEqual({ kind: "flight", flightNumber: "EK 544", arrivalAt: EK.arrivalAt });
    expect(arrivalStateOf({ arrival: null, selfArranged: true })).toEqual({ kind: "self" });
    expect(arrivalStateOf({ arrival: null, selfArranged: false })).toEqual({ kind: "none" });
  });
});

describe("memberArrivalNotice (a party member told someone else gave / changed their answer)", () => {
  const copy = {
    memberNoticeTitle: "Your arrival details",
    memberNoticeFlight: "{name} added your arrival: {flight}.",
    memberNoticeFlightChanged: "{name} changed your arrival to {flight}.",
    memberNoticeSelf: "{name} told us you'll make your own way to the venue.",
    memberNoticeCleared: "{name} removed your arrival details.",
  };
  const flight = (flightNumber: string, arrivalAt: string) => ({ kind: "flight" as const, flightNumber, arrivalAt });
  const notice = (before: ArrivalState, after: ArrivalState) =>
    memberArrivalNotice({ actorName: "Priya Kumar", before, after, timeZone: "Asia/Kolkata", copy });

  it("first flight, changed flight, own way, cleared; unchanged → null", () => {
    expect(notice({ kind: "none" }, flight("EK 544", "2026-12-07T22:05:00.000Z"))).toEqual({
      title: "Your arrival details",
      body: "Priya Kumar added your arrival: EK 544 · Tue, Dec 8, 3:35 AM IST.",
    });
    expect(notice({ kind: "self" }, flight("EK 544", "2026-12-07T22:05:00.000Z"))?.body).toMatch(/^Priya Kumar added your arrival/);
    expect(notice(flight("EK 544", "2026-12-07T22:05:00.000Z"), flight("EK 546", "2026-12-08T10:00:00.000Z"))?.body).toBe(
      "Priya Kumar changed your arrival to EK 546 · Tue, Dec 8, 3:30 PM IST.",
    );
    expect(notice({ kind: "none" }, { kind: "self" })?.body).toBe("Priya Kumar told us you'll make your own way to the venue.");
    expect(notice({ kind: "self" }, { kind: "none" })?.body).toBe("Priya Kumar removed your arrival details.");
    expect(notice({ kind: "self" }, { kind: "self" })).toBeNull();
    expect(notice(flight("EK 544", "2026-12-07T22:05:00.000Z"), flight("EK 544", "2026-12-07T22:05:00.000Z"))).toBeNull();
  });
});
