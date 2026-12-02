/** Pure helpers for the admin forms: form state ⇄ API payloads (incl. IST ⇄ UTC conversion). */
import { EVENT_CATEGORIES, type EventCategory, type EventInput, type GuestInput, type GuestRecord, type GuestUpsertInput, type Hotel, type HotelInput, type Role, type WeddingEvent } from "./types";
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
  /** "everyone" = no restriction; "tags" = only guests carrying one of `audience` */
  audienceMode: AudienceMode;
  /** selected guest tags (lower-case) when audienceMode is "tags" */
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
  audienceMode: "everyone",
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
    audienceMode: e.audience.length ? "tags" : "everyone",
    audience: normalizeTags(e.audience),
    reminderMinutesBefore: e.reminderMinutesBefore == null ? "" : String(e.reminderMinutesBefore),
    published: e.published,
    notify: false,
  };
}

/** "family, Friends ,, vip" → ["family", "friends", "vip"] (trimmed, lower-cased, de-duplicated). */
export function parseTags(input: string): string[] {
  return [...new Set(input.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean))];
}

/** Trim, lower-case and de-duplicate a list of tags (order kept). */
export function normalizeTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];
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
  const audience = audienceFromForm(v.audienceMode, v.audience);
  if (!audience) errors.audience = AUDIENCE_REQUIRED;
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
    audience: audience!,
    reminderMinutesBefore: v.reminderMinutesBefore === "" ? null : Number(v.reminderMinutesBefore),
    published: v.published,
  };
  if (v.notify) payload.notify = true;
  return { payload, errors };
}

// ---------------------------------------------------------------------------------------------
// Audience (who an event / notification is for): "everyone" or guests carrying one of the chosen tags.

export type AudienceMode = "everyone" | "tags";

export const AUDIENCE_REQUIRED = "Choose at least one tag, or Everyone";

/** Form state → API `audience` ([] = everyone). null when "tags" is chosen but none are ticked. */
export function audienceFromForm(mode: AudienceMode, tags: readonly string[]): string[] | null {
  if (mode === "everyone") return [];
  const list = normalizeTags(tags);
  return list.length ? list : null;
}

/** What the audience pickers offer: every tag on a guest, how many guests carry it, and who it reaches. */
export interface AudienceOptions {
  /** Guests (role "guest") in total — what "Everyone" reaches. */
  total: number;
  /** Tags found on guests, alphabetical, with the number of guests (role "guest") carrying each. */
  tags: { tag: string; guests: number }[];
  /** Distinct tag combinations among guests and how many guests have each (to count overlapping tags once). */
  groups: { tags: string[]; count: number }[];
}

export const EMPTY_AUDIENCE_OPTIONS: AudienceOptions = { total: 0, tags: [], groups: [] };

/** Builds the picker options from the guest list. Admins are left out of the counts (they always get every push). */
export function buildAudienceOptions(guests: readonly Pick<GuestRecord, "role" | "tags">[]): AudienceOptions {
  const perTag = new Map<string, number>();
  const groups = new Map<string, { tags: string[]; count: number }>();
  const allTags = new Set<string>();
  let total = 0;
  for (const g of guests) {
    const tags = normalizeTags(g.tags).sort();
    for (const t of tags) allTags.add(t);
    if (g.role === "admin") continue;
    total++;
    for (const t of tags) perTag.set(t, (perTag.get(t) ?? 0) + 1);
    const key = tags.join(",");
    const grp = groups.get(key) ?? { tags, count: 0 };
    grp.count++;
    groups.set(key, grp);
  }
  return {
    total,
    tags: [...allTags].sort().map((tag) => ({ tag, guests: perTag.get(tag) ?? 0 })),
    groups: [...groups.values()].filter((grp) => grp.tags.length > 0),
  };
}

/** Number of guests an audience reaches ([] = everyone); a guest with several chosen tags counts once. */
export function audienceReach(options: AudienceOptions, audience: readonly string[]): number {
  if (audience.length === 0) return options.total;
  const chosen = new Set(normalizeTags(audience));
  return options.groups.reduce((n, grp) => (grp.tags.some((t) => chosen.has(t)) ? n + grp.count : n), 0);
}

export const guestCount = (n: number) => `${n} guest${n === 1 ? "" : "s"}`;

export interface NotifyFormValues {
  title: string;
  body: string;
  url: string;
  audienceMode: AudienceMode;
  audience: string[];
}

export const EMPTY_NOTIFY_FORM: NotifyFormValues = { title: "", body: "", url: "", audienceMode: "everyone", audience: [] };

export interface NotifyPayload {
  title: string;
  body: string;
  url?: string;
  /** Guest tags; omitted = everyone. */
  audience?: string[];
}

export function buildNotifyPayload(v: NotifyFormValues): { payload: NotifyPayload | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (!v.title.trim()) errors.title = "Title is required";
  if (!v.body.trim()) errors.body = "Message is required";
  const audience = audienceFromForm(v.audienceMode, v.audience);
  if (!audience) errors.audience = AUDIENCE_REQUIRED;
  if (Object.keys(errors).length > 0) return { payload: null, errors };
  const payload: NotifyPayload = { title: v.title.trim(), body: v.body.trim() };
  if (v.url.trim()) payload.url = v.url.trim();
  if (audience!.length) payload.audience = audience!;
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

/** An existing guest → the form (for Edit). */
export function guestToForm(g: GuestRecord): GuestFormValues {
  const a = g.accommodation;
  return {
    firstName: g.firstName,
    lastName: g.lastName,
    phone: g.phone,
    role: g.role,
    tags: g.tags.join(", "),
    partyName: g.partyName ?? "",
    partySize: g.partySize == null ? "" : String(g.partySize),
    hotelName: a.hotelName ?? "",
    stayingOnProperty: a.stayingOnProperty,
    roomNumber: a.roomNumber ?? "",
    roommates: a.roommates ?? "",
    checkIn: a.checkIn ?? "",
    checkOut: a.checkOut ?? "",
    extraBed: a.extraBed,
    notes: a.notes ?? "",
  };
}

/** The nested single-guest payload → the flat parameters of the upsert procedure (every field present). */
export function flattenGuestPayload(p: GuestInput): Required<Omit<GuestUpsertInput, "id" | "arrivalFlight" | "arrivalAt" | "arrivalSelfArranged">> {
  const a = p.accommodation ?? {};
  return {
    firstName: p.firstName,
    lastName: p.lastName,
    phone: p.phone,
    role: p.role ?? "guest",
    tags: p.tags ?? [],
    hotelName: a.hotelName ?? null,
    stayingOnProperty: a.stayingOnProperty ?? false,
    roomNumber: a.roomNumber ?? null,
    roommates: a.roommates ?? null,
    checkIn: a.checkIn ?? null,
    checkOut: a.checkOut ?? null,
    notes: a.notes ?? null,
    partyName: p.partyName ?? null,
    partySize: p.partySize ?? null,
    extraBed: a.extraBed ?? false,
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
