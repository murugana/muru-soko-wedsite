/** Pure helpers for the admin forms: form state ⇄ API payloads (incl. IST ⇄ UTC conversion). */
import { EVENT_CATEGORIES, type EventCategory, type EventInput, type GuestInput, type Hotel, type HotelInput, type Role, type WeddingEvent } from "./types";
import { utcIsoToZonedLocal, zonedLocalToUtcIso } from "./time";
import { normalizePartyName } from "./arrival";

export const REMINDER_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "No reminder" },
  { value: "15", label: "15 minutes before" },
  { value: "30", label: "30 minutes before" },
  { value: "60", label: "1 hour before" },
  { value: "90", label: "1½ hours before" },
  { value: "120", label: "2 hours before" },
  { value: "1440", label: "1 day before" },
];

export interface EventFormValues {
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string;
  mapUrl: string;
  onProperty: boolean;
  /** datetime-local wall clock in the wedding zone (IST) */
  startsAtLocal: string;
  endsAtLocal: string;
  dressCode: string;
  /** comma-separated tags */
  audience: string;
  /** "" = none, otherwise minutes */
  reminderMinutesBefore: string;
  published: boolean;
  notify: boolean;
}

export const EMPTY_EVENT_FORM: EventFormValues = {
  title: "",
  description: "",
  category: "social",
  venueName: "",
  venueAddress: "",
  mapUrl: "",
  onProperty: true,
  startsAtLocal: "",
  endsAtLocal: "",
  dressCode: "",
  audience: "",
  reminderMinutesBefore: "60",
  published: true,
  notify: false,
};

export function eventToFormValues(e: WeddingEvent, timeZone: string): EventFormValues {
  return {
    title: e.title,
    description: e.description,
    category: e.category,
    venueName: e.venueName,
    venueAddress: e.venueAddress ?? "",
    mapUrl: e.mapUrl ?? "",
    onProperty: e.onProperty,
    startsAtLocal: utcIsoToZonedLocal(e.startsAt, timeZone),
    endsAtLocal: utcIsoToZonedLocal(e.endsAt, timeZone),
    dressCode: e.dressCode ?? "",
    audience: e.audience.join(", "),
    reminderMinutesBefore: e.reminderMinutesBefore == null ? "" : String(e.reminderMinutesBefore),
    published: e.published,
    notify: false,
  };
}

/** "family, Friends ,, vip" → ["family", "friends", "vip"] (trimmed, lower-cased, de-duplicated). */
export function parseTags(input: string): string[] {
  return [...new Set(input.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

const blankToNull = (s: string) => (s.trim() === "" ? null : s.trim());

export type EventPayload = EventInput & { notify?: boolean };

export function buildEventPayload(
  v: EventFormValues,
  timeZone: string,
): { payload: EventPayload | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!v.title.trim()) errors.title = "Title is required";
  if (!v.venueName.trim()) errors.venueName = "Venue is required";
  if (!EVENT_CATEGORIES.includes(v.category)) errors.category = "Choose a category";
  const startsAt = zonedLocalToUtcIso(v.startsAtLocal, timeZone);
  if (!startsAt) errors.startsAt = "Start date & time is required";
  let endsAt: string | null = null;
  if (v.endsAtLocal.trim()) {
    endsAt = zonedLocalToUtcIso(v.endsAtLocal, timeZone);
    if (!endsAt) errors.endsAt = "Invalid end time";
    else if (startsAt && endsAt <= startsAt) errors.endsAt = "End must be after the start";
  }
  const mapUrl = blankToNull(v.mapUrl);
  if (mapUrl && !/^https?:\/\//i.test(mapUrl)) errors.mapUrl = "Map link must start with http(s)://";
  if (Object.keys(errors).length > 0) return { payload: null, errors };

  const payload: EventPayload = {
    title: v.title.trim(),
    description: v.description.trim(),
    category: v.category,
    venueName: v.venueName.trim(),
    venueAddress: blankToNull(v.venueAddress),
    mapUrl,
    onProperty: v.onProperty,
    startsAt: startsAt!,
    endsAt,
    dressCode: blankToNull(v.dressCode),
    audience: parseTags(v.audience),
    reminderMinutesBefore: v.reminderMinutesBefore === "" ? null : Number(v.reminderMinutesBefore),
    published: v.published,
  };
  if (v.notify) payload.notify = true;
  return { payload, errors };
}

export interface GuestFormValues {
  firstName: string;
  lastName: string;
  phone: string;
  role: Role;
  tags: string;
  partyName: string;
  /** Number of people in the party ("" = not set). */
  partySize: string;
  hotelName: string;
  stayingOnProperty: boolean;
  roomNumber: string;
  roommates: string;
  checkIn: string;
  checkOut: string;
  extraBed: boolean;
  notes: string;
}

export const EMPTY_GUEST_FORM: GuestFormValues = {
  firstName: "",
  lastName: "",
  phone: "",
  role: "guest",
  tags: "",
  partyName: "",
  partySize: "",
  hotelName: "",
  stayingOnProperty: true,
  roomNumber: "",
  roommates: "",
  checkIn: "",
  checkOut: "",
  extraBed: false,
  notes: "",
};

export function buildGuestPayload(v: GuestFormValues): { payload: GuestInput | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!v.firstName.trim()) errors.firstName = "First name is required";
  if (!v.lastName.trim()) errors.lastName = "Last name is required";
  if (v.phone.replace(/\D/g, "").length < 4) errors.phone = "Phone needs at least 4 digits";
  const sizeRaw = v.partySize.trim();
  const partySize = sizeRaw ? Number(sizeRaw) : null;
  if (partySize !== null && (!Number.isInteger(partySize) || partySize < 1 || partySize > 50))
    errors.partySize = "Number of people must be a whole number from 1 to 50";
  if (Object.keys(errors).length > 0) return { payload: null, errors };
  return {
    payload: {
      firstName: v.firstName.trim(),
      lastName: v.lastName.trim(),
      phone: v.phone.trim(),
      role: v.role,
      tags: parseTags(v.tags),
      partyName: normalizePartyName(v.partyName),
      partySize,
      accommodation: {
        hotelName: blankToNull(v.hotelName),
        stayingOnProperty: v.stayingOnProperty,
        roomNumber: blankToNull(v.roomNumber),
        roommates: blankToNull(v.roommates),
        checkIn: blankToNull(v.checkIn),
        checkOut: blankToNull(v.checkOut),
        extraBed: v.extraBed,
        notes: blankToNull(v.notes),
      },
    },
    errors,
  };
}

/** Extracts a friendly message from an API error response. */
export async function apiErrorMessage(res: Response, fallback = "Something went wrong"): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string; issues?: Record<string, string> };
    const issues = body.issues ? Object.values(body.issues).join(" · ") : "";
    return [body.error, issues].filter(Boolean).join(" — ") || fallback;
  } catch {
    return `${fallback} (${res.status})`;
  }
}

export interface HotelFormValues {
  name: string;
  address: string;
  mapUrl: string;
  latitude: string;
  longitude: string;
  phone: string;
}

export const EMPTY_HOTEL_FORM: HotelFormValues = { name: "", address: "", mapUrl: "", latitude: "", longitude: "", phone: "" };

export function hotelToForm(h: Hotel): HotelFormValues {
  return {
    name: h.name,
    address: h.address ?? "",
    mapUrl: h.mapUrl ?? "",
    latitude: h.latitude == null ? "" : String(h.latitude),
    longitude: h.longitude == null ? "" : String(h.longitude),
    phone: h.phone ?? "",
  };
}

/** Accepts "12.79" or a pasted "12.79, 80.24" pair (Google Maps "copy coordinates") in the latitude box. */
export function buildHotelPayload(v: HotelFormValues): { payload: HotelInput | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  let latRaw = v.latitude.trim();
  let lngRaw = v.longitude.trim();
  const pair = latRaw.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (pair && !lngRaw) [latRaw, lngRaw] = [pair[1], pair[2]];
  const num = (raw: string, key: "latitude" | "longitude", label: string, max: number): number | null => {
    if (!raw) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || Math.abs(n) > max) {
      errors[key] = `${label} must be a number between -${max} and ${max}`;
      return null;
    }
    return n;
  };
  const latitude = num(latRaw, "latitude", "Latitude", 90);
  const longitude = num(lngRaw, "longitude", "Longitude", 180);
  if (!errors.latitude && !errors.longitude && (latitude === null) !== (longitude === null)) {
    errors.longitude = "Enter both latitude and longitude, or neither";
  }
  if (!v.name.trim()) errors.name = "Name is required";
  const mapUrl = v.mapUrl.trim();
  if (mapUrl && !/^https?:\/\//i.test(mapUrl)) errors.mapUrl = "Paste the full link, starting with https://";
  if (Object.keys(errors).length > 0) return { payload: null, errors };
  return {
    payload: {
      name: v.name.trim(),
      address: blankToNull(v.address),
      mapUrl: blankToNull(mapUrl),
      latitude,
      longitude,
      phone: blankToNull(v.phone),
    },
    errors,
  };
}
