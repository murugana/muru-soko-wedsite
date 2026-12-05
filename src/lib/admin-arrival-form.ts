/**
 * The "Arrival in Chennai" part of the admin guest form: a guest's own arrival answer — a flight (number + landing
 * time in the wedding time zone), "making their own way", or nothing yet. Pure; turned into the upsert procedure's
 * arrival parameters (`arrivalFlight`, `arrivalAt`, `arrivalSelfArranged`; rules in resolveArrival). The party counts
 * as covered once any member has an answer, so filling it in here also takes the guest's party off the "missing
 * arrival" list and removes the arrival banner from their home page; clearing it brings both back (if nobody else in
 * the party has answered).
 */
import { isValidFlightNumber, normalizeFlightNumber } from "./arrival";
import { utcIsoToZonedLocal, zonedLocalToUtcIso } from "./time";
import type { GuestRecord, GuestUpsertInput } from "./types";

export type ArrivalMode = "none" | "flight" | "self";

export interface ArrivalFormValues {
  mode: ArrivalMode;
  flightNumber: string;
  /** Landing time as typed into a datetime-local input, wall clock in the wedding time zone ("2026-12-08T03:05"). */
  landsAt: string;
}

export const EMPTY_ARRIVAL_FORM: ArrivalFormValues = { mode: "none", flightNumber: "", landsAt: "" };

/** A guest's own stored answer → the form. */
export function arrivalToAdminForm(g: Pick<GuestRecord, "arrival" | "arrivalSelfArranged">, timeZone: string): ArrivalFormValues {
  if (g.arrival) return { mode: "flight", flightNumber: g.arrival.flightNumber, landsAt: utcIsoToZonedLocal(g.arrival.arrivalAt, timeZone) };
  if (g.arrivalSelfArranged) return { mode: "self", flightNumber: "", landsAt: "" };
  return EMPTY_ARRIVAL_FORM;
}

type ArrivalParams = Pick<GuestUpsertInput, "arrivalFlight" | "arrivalAt" | "arrivalSelfArranged">;

/** The form's values → what the guest's answer should be, or field errors (keys flightNumber / landsAt). */
function resolve(v: ArrivalFormValues, timeZone: string): { want: { flight: string; at: string } | "self" | null; errors: Record<string, string> } {
  if (v.mode === "none") return { want: null, errors: {} };
  if (v.mode === "self") return { want: "self", errors: {} };
  const errors: Record<string, string> = {};
  const flight = normalizeFlightNumber(v.flightNumber);
  if (!flight) errors.flightNumber = "Flight number is required";
  else if (!isValidFlightNumber(flight)) errors.flightNumber = "Flight number looks like EK 544";
  const at = v.landsAt.trim() ? zonedLocalToUtcIso(v.landsAt.trim(), timeZone) : null;
  if (!v.landsAt.trim()) errors.landsAt = "Landing date and time is required";
  else if (!at) errors.landsAt = "Landing date and time isn't valid";
  return Object.keys(errors).length ? { want: null, errors } : { want: { flight, at: at! }, errors };
}

/**
 * The arrival part → upsert parameters. Adding (no `original`): only when an answer is given. Editing: only when it
 * differs from `original` — a flight sends arrivalFlight + arrivalAt (clears "own way"), "own way" sends
 * arrivalSelfArranged: true (clears the flight), "not entered yet" clears all three.
 */
export function buildArrivalUpsert(
  v: ArrivalFormValues,
  timeZone: string,
  original?: ArrivalFormValues,
): { params: ArrivalParams; errors: Record<string, string> } {
  const next = resolve(v, timeZone);
  if (Object.keys(next.errors).length) return { params: {}, errors: next.errors };
  const prev = original ? resolve(original, timeZone).want : null;
  const same =
    next.want === prev ||
    (typeof next.want === "object" && next.want && typeof prev === "object" && prev && next.want.flight === prev.flight && next.want.at === prev.at);
  if (original && same) return { params: {}, errors: {} };
  if (next.want === null) return { params: original ? { arrivalFlight: null, arrivalAt: null, arrivalSelfArranged: false } : {}, errors: {} };
  if (next.want === "self") return { params: { arrivalSelfArranged: true }, errors: {} };
  return { params: { arrivalFlight: next.want.flight, arrivalAt: next.want.at }, errors: {} };
}
