import {
  countdown,
  dayKey,
  formatDayLong,
  formatDualTime,
  formatTime,
  formatTimeRange,
  tzAbbreviation,
  utcIsoToZonedLocal,
  zonedLocalToUtcIso,
} from "@/lib/time";

const IST = "Asia/Kolkata";
const SEA = "America/Los_Angeles";

describe("formatting", () => {
  const muhurtham = "2026-12-10T02:00:00.000Z"; // 7:30 AM IST

  it("formats IST time", () => {
    expect(formatTime(muhurtham, IST)).toBe("7:30 AM");
  });

  it("labels IST and Pacific zones", () => {
    expect(tzAbbreviation(muhurtham, IST)).toBe("IST");
    expect(tzAbbreviation(muhurtham, SEA)).toBe("PST");
    expect(tzAbbreviation("2026-07-01T00:00:00Z", SEA)).toBe("PDT");
  });

  it("formats dual times with the Seattle weekday (previous evening)", () => {
    expect(formatDualTime(muhurtham, { timeZone: IST, homeTimeZone: SEA, homeCity: "Seattle" })).toEqual({
      primary: "7:30 AM IST",
      secondary: "Seattle 6:00 PM Wed",
    });
  });

  it("formats day labels and keys in the zone", () => {
    expect(formatDayLong(muhurtham, IST)).toBe("Thursday, December 10");
    expect(dayKey("2026-12-09T19:30:00Z", IST)).toBe("2026-12-10");
    expect(dayKey("2026-12-09T19:30:00Z", "UTC")).toBe("2026-12-09");
  });

  it("formats ranges, sharing the meridiem when equal", () => {
    expect(formatTimeRange("2026-12-10T02:00:00Z", "2026-12-10T05:00:00Z", IST)).toBe("7:30 – 10:30 AM");
    expect(formatTimeRange("2026-12-10T06:00:00Z", "2026-12-10T08:00:00Z", IST)).toBe("11:30 AM – 1:30 PM");
    expect(formatTimeRange("2026-12-10T02:00:00Z", null, IST)).toBe("7:30 AM");
  });
});

describe("zoned local ⇄ UTC", () => {
  it("converts IST wall clock to UTC", () => {
    expect(zonedLocalToUtcIso("2026-12-10T07:30", IST)).toBe("2026-12-10T02:00:00.000Z");
    expect(zonedLocalToUtcIso("2026-12-10T01:00", IST)).toBe("2026-12-09T19:30:00.000Z");
  });
  it("handles DST zones", () => {
    expect(zonedLocalToUtcIso("2026-07-01T12:00", SEA)).toBe("2026-07-01T19:00:00.000Z");
    expect(zonedLocalToUtcIso("2026-12-01T12:00", SEA)).toBe("2026-12-01T20:00:00.000Z");
  });
  it("rejects invalid input", () => {
    expect(zonedLocalToUtcIso("", IST)).toBeNull();
    expect(zonedLocalToUtcIso("tomorrow", IST)).toBeNull();
  });
  it("round-trips UTC → IST local", () => {
    expect(utcIsoToZonedLocal("2026-12-10T02:00:00.000Z", IST)).toBe("2026-12-10T07:30");
    expect(utcIsoToZonedLocal("2026-12-09T19:30:00.000Z", IST)).toBe("2026-12-10T01:00");
    expect(utcIsoToZonedLocal(null, IST)).toBe("");
  });
});

describe("countdown", () => {
  it("splits remaining time into units", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const target = now + ((3 * 24 + 4) * 3600 + 5 * 60 + 6) * 1000 + 999;
    expect(countdown(target, now)).toEqual({ days: 3, hours: 4, minutes: 5, seconds: 6, totalMs: target - now, done: false });
  });
  it("is zero and done once reached", () => {
    const c = countdown("2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z");
    expect(c).toMatchObject({ days: 0, hours: 0, minutes: 0, seconds: 0, totalMs: 0, done: true });
  });
});
