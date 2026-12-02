/** Arrival parameters of the guest upsert procedure: schema (normalising, IST → UTC) and resolveArrival rules. */
import { describe, expect, it } from "vitest";
import { resolveArrival, upsertIssues } from "@/server/guest-upsert";
import { guestUpsertItemSchema } from "@/server/validation";

describe("arrival parameters", () => {
  it("normalises the flight and converts arrivalAt (IST wall clock or zoned ISO) to UTC", () => {
    expect(guestUpsertItemSchema.parse({ arrivalFlight: " ek  544 ", arrivalAt: "2026-12-08 03:35", arrivalSelfArranged: false })).toEqual({
      arrivalFlight: "EK 544",
      arrivalAt: "2026-12-07T22:05:00.000Z",
      arrivalSelfArranged: false,
    });
    expect(guestUpsertItemSchema.parse({ arrivalAt: "2026-12-08T03:35:00+05:30" }).arrivalAt).toBe("2026-12-07T22:05:00.000Z");
    expect(guestUpsertItemSchema.parse({ arrivalAt: "2026-12-07T22:05:00Z" }).arrivalAt).toBe("2026-12-07T22:05:00.000Z");
    expect(guestUpsertItemSchema.parse({ arrivalFlight: null, arrivalAt: "", arrivalSelfArranged: null })).toEqual({
      arrivalFlight: null,
      arrivalAt: null,
      arrivalSelfArranged: null,
    });
  });

  it("rejects bad flights, times and booleans with readable messages", () => {
    const r = guestUpsertItemSchema.safeParse({ arrivalFlight: "Emirates", arrivalAt: "tomorrow", arrivalSelfArranged: "yes" });
    expect(r.success).toBe(false);
    const issues = upsertIssues(r.error!);
    expect(issues.arrivalFlight).toMatch(/flight number like EK 544/);
    expect(issues.arrivalAt).toMatch(/2026-12-08 03:05/);
    expect(issues.arrivalSelfArranged).toMatch(/true or false/);
    expect(upsertIssues(guestUpsertItemSchema.safeParse({ arrivalAt: "2031-01-01 10:00" }).error!).arrivalAt).toMatch(/check the arrival date/);
  });
});

describe("resolveArrival", () => {
  const flight = { arrivalFlight: "EK 544", arrivalAt: new Date("2026-12-07T22:05:00.000Z"), arrivalSelfArranged: false };
  const own = { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: true };
  const none = { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false };
  const at = "2026-12-07T20:10:00.000Z";

  it("changes nothing when no arrival parameter is given", () => {
    expect(resolveArrival({}, flight)).toEqual({ set: {} });
  });

  it("a flight needs a time (given now or stored), and clears 'own way'", () => {
    expect(resolveArrival({ arrivalFlight: "QR 528" }, none)).toEqual({ errors: { arrivalAt: expect.stringMatching(/required/) } });
    expect(resolveArrival({ arrivalAt: at }, undefined)).toEqual({ errors: { arrivalFlight: expect.stringMatching(/required/) } });
    expect(resolveArrival({ arrivalFlight: "QR 528" }, flight)).toEqual({
      set: { arrivalFlight: "QR 528", arrivalAt: "2026-12-07T22:05:00.000Z", arrivalSelfArranged: false },
    });
    expect(resolveArrival({ arrivalFlight: "QR 528", arrivalAt: at }, own)).toEqual({
      set: { arrivalFlight: "QR 528", arrivalAt: at, arrivalSelfArranged: false },
    });
  });

  it("null on one of the pair clears both; 'own way' clears the flight and can't come with one", () => {
    expect(resolveArrival({ arrivalFlight: null }, flight)).toEqual({ set: { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false } });
    expect(resolveArrival({ arrivalAt: null }, flight)).toEqual({ set: { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false } });
    expect(resolveArrival({ arrivalSelfArranged: true }, flight)).toEqual({ set: { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: true } });
    expect(resolveArrival({ arrivalSelfArranged: true, arrivalFlight: "QR 528", arrivalAt: at }, none)).toEqual({
      errors: { arrivalSelfArranged: expect.stringMatching(/not both/) },
    });
    expect(resolveArrival({ arrivalSelfArranged: null }, own)).toEqual({ set: { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false } });
  });
});
