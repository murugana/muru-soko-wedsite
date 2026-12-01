import { buildIcs, icsDate, icsEscape, icsFold } from "@/lib/ics";
import { makeEvent } from "./fixtures";

describe("ics", () => {
  it("formats UTC dates", () => {
    expect(icsDate("2026-12-10T02:00:00.000Z")).toBe("20261210T020000Z");
  });
  it("escapes text", () => {
    expect(icsEscape("a, b; c\\d\ne")).toBe("a\\, b\\; c\\\\d\\ne");
  });
  it("folds long lines at 75 octets", () => {
    const folded = icsFold("X".repeat(200));
    expect(folded.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    expect(folded.replace(/\r\n /g, "")).toBe("X".repeat(200));
  });
  it("builds a calendar with events and alarms", () => {
    const e = makeEvent({
      slug: "muhurtham",
      title: "Muhurtham, the ceremony",
      startsAt: "2026-12-10T02:00:00.000Z",
      endsAt: null,
      venueName: "Seaside Mandapam",
      venueAddress: "ECR",
      reminderMinutesBefore: 90,
    });
    const ics = buildIcs([e], { calendarName: "Muru & Soko", now: new Date("2026-12-01T00:00:00Z") });
    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("UID:muhurtham@");
    expect(ics).toContain("DTSTART:20261210T020000Z");
    expect(ics).toContain("DTEND:20261210T040000Z");
    expect(ics).toContain("SUMMARY:Muhurtham\\, the ceremony");
    expect(ics).toContain("LOCATION:Seaside Mandapam\\, ECR");
    expect(ics).toContain("TRIGGER:-PT90M");
    expect(ics.trimEnd().endsWith("END:VCALENDAR")).toBe(true);
  });
});
