/** Pure helpers for the admin forms: form state ⇄ API payloads (incl. IST ⇄ UTC conversion). */
import { EVENT_CATEGORIES, type EventCategory, type EventInput, type GuestInput, type GuestRecord, type GuestUpsertInput, type Hotel, type HotelInput, type Role, type WeddingEvent } from "./types";
import { utcIsoToZonedLocal, zonedLocalToUtcIso } from "./time";
import { normalizePartyName } from "./arrival";
import { MAX_PARTY_PEOPLE, PARTY_SIZE_MISMATCH } from "./party-counts";
import {
  ADMIN_TEST_AUDIENCE,
  canSeeEvent,
  EVENT_INVITATION_KEYS,
  inNotificationAudience,
  INVITATIONS,
  knownInvitations,
  NO_INVITATION,
  normalizeInvitations,
  type Invitation,
} from "./invitations";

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
  /** Invitation keys whose holders see the event (at least one). */
  audience: string[];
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
  audience: [],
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
    // Keys no longer on the invitation list (old free-form tags) are dropped; the admin-only test audience stays.
    audience: normalizeInvitations(e.audience).filter((k) => EVENT_INVITATION_KEYS.includes(k) || k === ADMIN_TEST_AUDIENCE),
    reminderMinutesBefore: e.reminderMinutesBefore == null ? "" : String(e.reminderMinutesBefore),
    published: e.published,
    notify: false,
  };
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
  const audience = normalizeInvitations(v.audience);
  if (audience.length === 0) errors.audience = EVENT_AUDIENCE_REQUIRED;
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
    audience,
    reminderMinutesBefore: v.reminderMinutesBefore === "" ? null : Number(v.reminderMinutesBefore),
    published: v.published,
  };
  if (v.notify) payload.notify = true;
  return { payload, errors };
}

// ---------------------------------------------------------------------------------------------
// Invitations: who an event is for (event rule) and who a notification goes to (exact match).

export const EVENT_AUDIENCE_REQUIRED = "Choose at least one invitation";
export const NOTIFY_AUDIENCE_REQUIRED = "Pick at least one invitation (or “No invitation set”) to send to";

/** What the invitation pickers show: the invitation list and how many guests each choice reaches. */
export interface InvitationOptions {
  /** The invitation list (content/invitations.json), in its order. */
  invitations: Invitation[];
  /** Guests (role "guest") in total. Admins are left out of the counts (they see every event and get every push). */
  total: number;
  /** Guests (role "guest") holding each key exactly; `none` = guests with no invitation set. */
  counts: Record<string, number>;
  /** Distinct combinations of valid keys among guests (in list order; [] = no invitation) and how many have each. */
  groups: { keys: string[]; count: number }[];
}

export const EMPTY_INVITATION_OPTIONS: InvitationOptions = { invitations: [...INVITATIONS], total: 0, counts: {}, groups: [] };

/** Builds the picker counts from the guest list (admin page: from the cached `listGuests()`). */
export function buildInvitationOptions(
  guests: readonly Pick<GuestRecord, "role" | "invitations">[],
  invitations: readonly Invitation[] = INVITATIONS,
): InvitationOptions {
  const keys = invitations.map((i) => i.key);
  const counts: Record<string, number> = Object.fromEntries([...keys, NO_INVITATION].map((k) => [k, 0]));
  const groups = new Map<string, { keys: string[]; count: number }>();
  let total = 0;
  for (const g of guests) {
    if (g.role === "admin") continue;
    total++;
    const mine = knownInvitations(g.invitations, keys);
    for (const k of mine.length ? mine : [NO_INVITATION]) counts[k]++;
    const id = mine.join(",");
    const grp = groups.get(id) ?? { keys: mine, count: 0 };
    grp.count++;
    groups.set(id, grp);
  }
  return { invitations: [...invitations], total, counts, groups: [...groups.values()] };
}

/** Guests a notification to `selection` reaches: exact match on their keys, `none` = no invitation (each once). */
export function notifyReach(options: InvitationOptions, selection: readonly string[]): number {
  return options.groups.reduce((n, grp) => (inNotificationAudience(grp.keys, selection) ? n + grp.count : n), 0);
}

/** Guests who can see an event for `audience` (guests with no invitation count as reception). */
export function eventReach(options: InvitationOptions, audience: readonly string[]): number {
  if (audience.length === 0) return 0;
  return options.groups.reduce((n, grp) => (canSeeEvent({ role: "guest", invitations: grp.keys }, audience) ? n + grp.count : n), 0);
}

export const guestCount = (n: number) => `${n} guest${n === 1 ? "" : "s"}`;

export interface NotifyFormValues {
  title: string;
  body: string;
  url: string;
  /** Chosen invitation keys (`none` = guests with no invitation set). */
  audience: string[];
}

export const EMPTY_NOTIFY_FORM: NotifyFormValues = { title: "", body: "", url: "", audience: [] };

export interface NotifyPayload {
  title: string;
  body: string;
  url?: string;
  /** Invitation keys (exact match; `none` = guests with no invitation set). At least one. */
  audience: string[];
}

export function buildNotifyPayload(v: NotifyFormValues): { payload: NotifyPayload | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!v.title.trim()) errors.title = "Title is required";
  if (!v.body.trim()) errors.body = "Message is required";
  const audience = normalizeInvitations(v.audience);
  if (audience.length === 0) errors.audience = NOTIFY_AUDIENCE_REQUIRED;
  if (Object.keys(errors).length > 0) return { payload: null, errors };
  const payload: NotifyPayload = { title: v.title.trim(), body: v.body.trim(), audience };
  if (v.url.trim()) payload.url = v.url.trim();
  return { payload, errors };
}

export interface GuestFormValues {
  firstName: string;
  lastName: string;
  phone: string;
  role: Role;
  /** Ticked invitation keys ([] = no invitation set → reception only). */
  invitations: string[];
  partyName: string;
  /** Number of people in the party ("" = not set). Filled in automatically from adults + kids (partySizeFromCounts). */
  partySize: string;
  /** Adults / kids in the party ("" = not set; one filled → the other counts as 0). */
  partyAdults: string;
  partyKids: string;
  hotelName: string;
  stayingOnProperty: boolean;
  roomNumber: string;
  roommates: string;
  checkIn: string;
  checkOut: string;
  extraBed: boolean;
  notes: string;
  /** A child (counted as a kid in room and party displays). */
  kid: boolean;
  /** Room needs: "" (any floor) / "first" / "ground"; separate beds; rooms with another guest ("First Last"). */
  floorNeed: string;
  separateBeds: boolean;
  roomsWith: string;
}

export const EMPTY_GUEST_FORM: GuestFormValues = {
  firstName: "",
  lastName: "",
  phone: "",
  role: "guest",
  invitations: [],
  partyName: "",
  partySize: "",
  partyAdults: "",
  partyKids: "",
  hotelName: "",
  stayingOnProperty: false,
  roomNumber: "",
  roommates: "",
  checkIn: "",
  checkOut: "",
  extraBed: false,
  notes: "",
  kid: false,
  floorNeed: "",
  separateBeds: false,
  roomsWith: "",
};

export function buildGuestPayload(v: GuestFormValues): { payload: GuestInput | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!v.firstName.trim()) errors.firstName = "First name is required";
  if (!v.lastName.trim()) errors.lastName = "Last name is required";
  // Blank phone = a guest who won't log in (e.g. a child).
  if (v.phone.trim() && v.phone.replace(/\D/g, "").length < 4) errors.phone = "Phone needs at least 4 digits (or leave it empty: no login)";
  const sizeRaw = v.partySize.trim();
  let partySize = sizeRaw ? Number(sizeRaw) : null;
  if (partySize !== null && (!Number.isInteger(partySize) || partySize < 1 || partySize > MAX_PARTY_PEOPLE))
    errors.partySize = `Number of people must be a whole number from 1 to ${MAX_PARTY_PEOPLE}`;
  // Adults / kids: one filled → the other is 0; both blank → no split (null). The total must match (resolvePartyCounts).
  const adultsRaw = v.partyAdults.trim();
  const kidsRaw = v.partyKids.trim();
  const hasSplit = adultsRaw !== "" || kidsRaw !== "";
  const partyAdults = hasSplit ? Number(adultsRaw || "0") : null;
  const partyKids = hasSplit ? Number(kidsRaw || "0") : null;
  const countOk = (n: number | null) => n === null || (Number.isInteger(n) && n >= 0 && n <= MAX_PARTY_PEOPLE);
  if (!countOk(partyAdults)) errors.partyAdults = `Adults must be a whole number from 0 to ${MAX_PARTY_PEOPLE}`;
  if (!countOk(partyKids)) errors.partyKids = `Kids must be a whole number from 0 to ${MAX_PARTY_PEOPLE}`;
  if (hasSplit && !errors.partyAdults && !errors.partyKids) {
    const total = partyAdults! + partyKids!;
    if (total < 1) errors.partyAdults = "A party needs at least 1 person";
    else if (total > MAX_PARTY_PEOPLE) errors.partyAdults = `Adults + kids must be at most ${MAX_PARTY_PEOPLE}`;
    else if (partySize === null) partySize = total;
    else if (!errors.partySize && partySize !== total) errors.partySize = PARTY_SIZE_MISMATCH;
  }
  if (Object.keys(errors).length > 0) return { payload: null, errors };
  return {
    payload: {
      firstName: v.firstName.trim(),
      lastName: v.lastName.trim(),
      phone: v.phone.trim() || null,
      role: v.role,
      invitations: knownInvitations(v.invitations),
      partyName: normalizePartyName(v.partyName),
      partySize,
      partyAdults,
      partyKids,
      kid: v.kid,
      floorNeed: v.floorNeed === "first" || v.floorNeed === "ground" ? v.floorNeed : null,
      separateBeds: v.separateBeds,
      roomsWith: blankToNull(v.roomsWith),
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

/**
 * The guest form's "Number of people" after adults / kids changed: their sum while at least one is filled in with a
 * valid count (so the three never disagree by accident); unchanged when both are blank or one isn't a number.
 */
export function partySizeFromCounts(v: Pick<GuestFormValues, "partySize" | "partyAdults" | "partyKids">): string {
  const a = v.partyAdults.trim();
  const k = v.partyKids.trim();
  if (a === "" && k === "") return v.partySize;
  if (![a, k].every((x) => x === "" || /^\d+$/.test(x))) return v.partySize;
  const total = Number(a || "0") + Number(k || "0");
  return total > 0 ? String(total) : v.partySize;
}

/** An existing guest → the form (for Edit). */
export function guestToForm(g: GuestRecord): GuestFormValues {
  const a = g.accommodation;
  return {
    firstName: g.firstName,
    lastName: g.lastName,
    phone: g.phone ?? "",
    role: g.role,
    // Only keys on the invitation list (old free-form tags are not offered and are dropped when invitations change).
    invitations: knownInvitations(g.invitations),
    partyName: g.partyName ?? "",
    partySize: g.partySize == null ? "" : String(g.partySize),
    partyAdults: g.partyAdults == null ? "" : String(g.partyAdults),
    partyKids: g.partyKids == null ? "" : String(g.partyKids),
    hotelName: a.hotelName ?? "",
    stayingOnProperty: a.stayingOnProperty,
    roomNumber: a.roomNumber ?? "",
    roommates: a.roommates ?? "",
    checkIn: a.checkIn ?? "",
    checkOut: a.checkOut ?? "",
    extraBed: a.extraBed,
    notes: a.notes ?? "",
    kid: !!g.kid,
    floorNeed: g.floorNeed ?? "",
    separateBeds: !!g.separateBeds,
    roomsWith: g.roomsWith ?? "",
  };
}

/** The nested single-guest payload → the flat parameters of the upsert procedure (every field present). */
export function flattenGuestPayload(p: GuestInput): Required<Omit<GuestUpsertInput, "id" | "tags" | "arrivalFlight" | "arrivalAt" | "arrivalSelfArranged">> {
  const a = p.accommodation ?? {};
  return {
    firstName: p.firstName,
    lastName: p.lastName,
    phone: p.phone,
    role: p.role ?? "guest",
    invitations: p.invitations ?? [],
    hotelName: a.hotelName ?? null,
    stayingOnProperty: a.stayingOnProperty ?? false,
    roomNumber: a.roomNumber ?? null,
    roommates: a.roommates ?? null,
    checkIn: a.checkIn ?? null,
    checkOut: a.checkOut ?? null,
    notes: a.notes ?? null,
    partyName: p.partyName ?? null,
    partySize: p.partySize ?? null,
    partyAdults: p.partyAdults ?? null,
    partyKids: p.partyKids ?? null,
    extraBed: a.extraBed ?? false,
    kid: p.kid ?? false,
    floorNeed: p.floorNeed ?? null,
    separateBeds: p.separateBeds ?? false,
    roomsWith: p.roomsWith ?? null,
  };
}

const sameValue = (a: unknown, b: unknown) => (Array.isArray(a) && Array.isArray(b) ? a.join("\u0000") === b.join("\u0000") : a === b);

/**
 * The guest form → one upsert parameter object.
 * - Adding (no `original`): every filled-in field (blank / default fields are left out, so a guest who already
 *   exists keeps them).
 * - Editing: `id` plus only the fields that differ from `original` (a blank field that had a value → null = clear).
 */
export function buildGuestUpsert(
  v: GuestFormValues,
  original?: { id: string; values: GuestFormValues },
): { item: GuestUpsertInput | null; errors: Record<string, string> } {
  const { payload, errors } = buildGuestPayload(v);
  if (!payload) return { item: null, errors };
  const next = flattenGuestPayload(payload);
  if (!original) {
    const item: GuestUpsertInput = {};
    for (const [k, val] of Object.entries(next)) {
      // Defaults of a new guest are left out too, so they never overwrite a guest who already exists.
      if (val === null || val === false || (k === "role" && val === "guest") || (Array.isArray(val) && val.length === 0)) continue;
      (item as Record<string, unknown>)[k] = val;
    }
    return { item, errors };
  }
  const before = buildGuestPayload(original.values).payload;
  const prev = before ? flattenGuestPayload(before) : null;
  const item: GuestUpsertInput = { id: original.id };
  for (const [k, val] of Object.entries(next)) {
    if (prev && sameValue(prev[k as keyof typeof prev], val)) continue;
    (item as Record<string, unknown>)[k] = val;
  }
  return { item, errors };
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
  venueTravel: string;
  venueDirectionsUrl: string;
}

export const EMPTY_HOTEL_FORM: HotelFormValues = {
  name: "",
  address: "",
  mapUrl: "",
  latitude: "",
  longitude: "",
  phone: "",
  venueTravel: "",
  venueDirectionsUrl: "",
};

export function hotelToForm(h: Hotel): HotelFormValues {
  return {
    name: h.name,
    address: h.address ?? "",
    mapUrl: h.mapUrl ?? "",
    latitude: h.latitude == null ? "" : String(h.latitude),
    longitude: h.longitude == null ? "" : String(h.longitude),
    phone: h.phone ?? "",
    venueTravel: h.venueTravel ?? "",
    venueDirectionsUrl: h.venueDirectionsUrl ?? "",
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
  const venueDirectionsUrl = v.venueDirectionsUrl.trim();
  if (venueDirectionsUrl && !/^https?:\/\//i.test(venueDirectionsUrl)) errors.venueDirectionsUrl = "Paste the full link, starting with https://";
  if (Object.keys(errors).length > 0) return { payload: null, errors };
  return {
    payload: {
      name: v.name.trim(),
      address: blankToNull(v.address),
      mapUrl: blankToNull(mapUrl),
      latitude,
      longitude,
      phone: blankToNull(v.phone),
      venueTravel: blankToNull(v.venueTravel),
      venueDirectionsUrl: blankToNull(venueDirectionsUrl),
    },
    errors,
  };
}
