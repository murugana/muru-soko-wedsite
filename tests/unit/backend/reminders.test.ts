import { describe, expect, it } from "vitest";
import { isReminderDue, reminderBody } from "@/server/reminders";

const start = new Date("2026-12-10T02:00:00Z");
const base = { published: true, startsAt: start, reminderMinutesBefore: 60, reminderSentAt: null };
const at = (minutesFromStart: number) => new Date(start.getTime() + minutesFromStart * 60_000);

describe("isReminderDue", () => {
  it("is not due before the reminder window", () => {
    expect(isReminderDue(base, at(-61))).toBe(false);
  });
  it("is due from startsAt - reminder until 15 minutes after start", () => {
    expect(isReminderDue(base, at(-60))).toBe(true);
    expect(isReminderDue(base, at(-5))).toBe(true);
    expect(isReminderDue(base, at(14))).toBe(true);
  });
  it("is stale 15+ minutes after start", () => {
    expect(isReminderDue(base, at(15))).toBe(false);
    expect(isReminderDue(base, at(120))).toBe(false);
  });
  it("skips unpublished, already-sent and reminder-less events", () => {
    expect(isReminderDue({ ...base, published: false }, at(-10))).toBe(false);
    expect(isReminderDue({ ...base, reminderSentAt: at(-30) }, at(-10))).toBe(false);
    expect(isReminderDue({ ...base, reminderMinutesBefore: null }, at(-10))).toBe(false);
  });
  it("a 0-minute reminder fires at start", () => {
    expect(isReminderDue({ ...base, reminderMinutesBefore: 0 }, at(-1))).toBe(false);
    expect(isReminderDue({ ...base, reminderMinutesBefore: 0 }, at(0))).toBe(true);
  });
});

describe("reminderBody", () => {
  it("describes the time left", () => {
    const e = { startsAt: start.toISOString(), venueName: "Mandapam", reminderMinutesBefore: 90 };
    expect(reminderBody(e, at(-90))).toMatch(/^Starts in 1 h 30 min/);
    expect(reminderBody(e, at(-30))).toMatch(/^Starts in 30 min/);
    expect(reminderBody(e, at(0))).toMatch(/^Starting now/);
    expect(reminderBody(e, at(-60))).toContain("Mandapam");
  });
});
