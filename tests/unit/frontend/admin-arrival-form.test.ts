import { describe, expect, it } from "vitest";
import { arrivalToAdminForm, buildArrivalUpsert, EMPTY_ARRIVAL_FORM } from "@/lib/admin-arrival-form";

const TZ = "Asia/Kolkata";
const flight = { flightNumber: "EK 544", arrivalAt: "2026-12-07T21:35:00.000Z", updatedAt: null };

describe("admin guest form: arrival", () => {
  it("loads a guest's own answer, landing time in IST", () => {
    expect(arrivalToAdminForm({ arrival: flight, arrivalSelfArranged: false }, TZ)).toEqual({ mode: "flight", flightNumber: "EK 544", landsAt: "2026-12-08T03:05" });
    expect(arrivalToAdminForm({ arrival: null, arrivalSelfArranged: true }, TZ)).toEqual({ mode: "self", flightNumber: "", landsAt: "" });
    expect(arrivalToAdminForm({ arrival: null, arrivalSelfArranged: false }, TZ)).toEqual(EMPTY_ARRIVAL_FORM);
  });

  it("adding: sends an answer only when one is given", () => {
    expect(buildArrivalUpsert(EMPTY_ARRIVAL_FORM, TZ)).toEqual({ params: {}, errors: {} });
    expect(buildArrivalUpsert({ mode: "flight", flightNumber: " ek  544 ", landsAt: "2026-12-08T03:05" }, TZ)).toEqual({
      params: { arrivalFlight: "EK 544", arrivalAt: "2026-12-07T21:35:00.000Z" },
      errors: {},
    });
    expect(buildArrivalUpsert({ mode: "self", flightNumber: "", landsAt: "" }, TZ)).toEqual({ params: { arrivalSelfArranged: true }, errors: {} });
  });

  it("editing: sends only a change; 'not entered yet' clears all three", () => {
    const had = { mode: "flight" as const, flightNumber: "EK 544", landsAt: "2026-12-08T03:05" };
    expect(buildArrivalUpsert({ ...had, flightNumber: "ek 544" }, TZ, had)).toEqual({ params: {}, errors: {} });
    expect(buildArrivalUpsert({ ...had, landsAt: "2026-12-08T04:00" }, TZ, had).params).toEqual({ arrivalFlight: "EK 544", arrivalAt: "2026-12-07T22:30:00.000Z" });
    expect(buildArrivalUpsert({ mode: "self", flightNumber: "", landsAt: "" }, TZ, had).params).toEqual({ arrivalSelfArranged: true });
    expect(buildArrivalUpsert(EMPTY_ARRIVAL_FORM, TZ, had).params).toEqual({ arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false });
    expect(buildArrivalUpsert(EMPTY_ARRIVAL_FORM, TZ, EMPTY_ARRIVAL_FORM).params).toEqual({});
    const self = { mode: "self" as const, flightNumber: "", landsAt: "" };
    expect(buildArrivalUpsert(self, TZ, self).params).toEqual({});
  });

  it("a flight needs a valid number and a landing time", () => {
    expect(buildArrivalUpsert({ mode: "flight", flightNumber: "", landsAt: "" }, TZ).errors).toEqual({
      flightNumber: "Flight number is required",
      landsAt: "Landing date and time is required",
    });
    expect(buildArrivalUpsert({ mode: "flight", flightNumber: "???", landsAt: "2026-12-08T03:05" }, TZ).errors).toEqual({ flightNumber: "Flight number looks like EK 544" });
    expect(buildArrivalUpsert({ mode: "flight", flightNumber: "EK 544", landsAt: "soon" }, TZ).errors).toEqual({ landsAt: "Landing date and time isn't valid" });
  });
});
