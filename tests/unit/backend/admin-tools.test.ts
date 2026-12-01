import { reminderSchedule, TEST_AUDIENCE_TAG } from "@/server/admin-tools";
import type { WeddingEvent } from "@/lib/types";

const base: WeddingEvent = {
  id: "1", slug: "e", title: "E", description: "", category: "wedding", venueName: "V", venueAddress: null, mapUrl: null,
  onProperty: true, startsAt: "2026-12-10T02:00:00.000Z", endsAt: null, dressCode: null, audience: [],
  reminderMinutesBefore: 60, reminderSentAt: null, published: true, createdAt: "", updatedAt: "",
};
const now = new Date("2026-12-10T00:00:00.000Z");
const one = (o: Partial<WeddingEvent>) => reminderSchedule([{ ...base, ...o }], now)[0];

describe("reminderSchedule", () => {
  it("computes the due time and pending status", () => {
    expect(one({})).toMatchObject({ status: "pending", dueAt: "2026-12-10T01:00:00.000Z", isTest: false });
  });
  it("marks off / unpublished / sent / missed", () => {
    expect(one({ reminderMinutesBefore: null })).toMatchObject({ status: "off", dueAt: null });
    expect(one({ published: false }).status).toBe("unpublished");
    expect(one({ reminderSentAt: "2026-12-10T01:00:00.000Z" }).status).toBe("sent");
    expect(one({ startsAt: "2026-12-09T23:40:00.000Z" }).status).toBe("missed");
    // Still within the 15-minute grace window after the start → pending (the next check will send it).
    expect(one({ startsAt: "2026-12-09T23:50:00.000Z" }).status).toBe("pending");
  });
  it("flags admin-only test events and sorts by start", () => {
    const list = reminderSchedule(
      [
        { ...base, id: "late", startsAt: "2026-12-11T00:00:00.000Z" },
        { ...base, id: "test", audience: [TEST_AUDIENCE_TAG], startsAt: "2026-12-10T00:10:00.000Z" },
      ],
      now,
    );
    expect(list.map((i) => i.id)).toEqual(["test", "late"]);
    expect(list[0].isTest).toBe(true);
  });
});
