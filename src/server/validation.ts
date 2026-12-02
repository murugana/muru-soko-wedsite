/** zod schemas for API input. */
import { z } from "zod";
import { EVENT_CATEGORIES } from "@/lib/types";
import { isValidFlightNumber, normalizeFlightNumber, normalizePartyName } from "@/lib/arrival";
import { digitsOnly, normalizeLastName } from "./normalize";

const isoDateTime = z
  .string()
  .trim()
  .refine((s) => /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s)), "Must be an ISO date-time");
const optText = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => (v ? v : null));
const tagList = z
  .array(z.string().trim().min(1).max(50))
  .max(50)
  .transform((tags) => [...new Set(tags.map((t) => t.toLowerCase()))]);
const ymd = z
  .string()
  .trim()
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), "Must be YYYY-MM-DD");

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers and dashes")
  .max(80);

const eventFields = {
  slug: slugSchema.optional(),
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().max(10000).default(""),
  category: z.enum(EVENT_CATEGORIES),
  venueName: z.string().trim().min(1, "Venue is required").max(200),
  venueAddress: optText,
  mapUrl: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^https?:\/\//i.test(v), "Must be an http(s) URL"),
  onProperty: z.boolean().default(true),
  startsAt: isoDateTime,
  endsAt: isoDateTime.nullish().transform((v) => v ?? null),
  dressCode: optText,
  audience: tagList.default([]),
  reminderMinutesBefore: z.number().int().min(0).max(7 * 24 * 60).nullish().transform((v) => v ?? null),
  published: z.boolean().default(true),
  notify: z.boolean().optional(),
};

export const eventCreateSchema = z
  .object(eventFields)
  .refine((e) => !e.endsAt || Date.parse(e.endsAt) > Date.parse(e.startsAt), {
    message: "End time must be after start time",
    path: ["endsAt"],
  });
export type EventCreateInput = z.infer<typeof eventCreateSchema>;

export const eventPatchSchema = z.object({
  slug: eventFields.slug,
  title: eventFields.title.optional(),
  description: z.string().max(10000).optional(),
  category: eventFields.category.optional(),
  venueName: eventFields.venueName.optional(),
  venueAddress: optText.optional(),
  mapUrl: eventFields.mapUrl.optional(),
  onProperty: z.boolean().optional(),
  startsAt: isoDateTime.optional(),
  endsAt: isoDateTime.nullish(),
  dressCode: optText.optional(),
  audience: tagList.optional(),
  reminderMinutesBefore: z.number().int().min(0).max(7 * 24 * 60).nullish(),
  published: z.boolean().optional(),
  notify: z.boolean().optional(),
});
export type EventPatchInput = z.infer<typeof eventPatchSchema>;

const phone = z
  .string()
  .trim()
  .min(1, "Phone is required")
  .max(40)
  .refine((p) => digitsOnly(p).length >= 4, "Phone must contain at least 4 digits");

const accommodationSchema = z
  .object({
    hotelName: optText,
    stayingOnProperty: z.boolean(),
    roomNumber: optText,
    roommates: optText,
    checkIn: ymd,
    checkOut: ymd,
    extraBed: z.boolean(),
    notes: optText,
  })
  .partial();

/** Party name: trimmed, inner spaces collapsed; blank → null. Missing → undefined (unchanged on PATCH). */
const partyName = z.string().max(200, "Party name is too long").nullable().transform(normalizePartyName).optional();
export const MAX_PARTY_SIZE = 50;
const partySize = z
  .number({ message: "Number of people (partySize) must be a whole number" })
  .int("Number of people must be a whole number")
  .min(1, "Number of people must be at least 1")
  .max(MAX_PARTY_SIZE, `Number of people must be at most ${MAX_PARTY_SIZE}`)
  .nullable()
  .optional();

export const guestCreateSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  phone,
  role: z.enum(["guest", "admin"]).default("guest"),
  tags: tagList.default([]),
  partyName,
  partySize,
  accommodation: accommodationSchema.default({}),
});
export type GuestCreateInput = z.infer<typeof guestCreateSchema>;

export const guestPatchSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phone: phone.optional(),
  role: z.enum(["guest", "admin"]).optional(),
  tags: tagList.optional(),
  partyName,
  partySize,
  accommodation: accommodationSchema.optional(),
});
export type GuestPatchInput = z.infer<typeof guestPatchSchema>;

/** Arrival times must fall in this window (UTC) — catches typos like the wrong year. */
export const ARRIVAL_WINDOW = { from: "2026-01-01T00:00:00Z", to: "2027-12-31T23:59:59Z" } as const;

/** PUT /api/me/arrival: flight number + landing time (UTC ISO), or both null to clear. */
export const arrivalSchema = z
  .object({
    flightNumber: z.string().max(40).nullish(),
    arrivalAt: z.string().trim().max(60).nullish(),
  })
  .transform((v, ctx) => {
    const flight = v.flightNumber ? normalizeFlightNumber(v.flightNumber) : "";
    const at = v.arrivalAt ?? "";
    if (!flight && !at) return { flightNumber: null, arrivalAt: null };
    let ok = true;
    const issue = (path: string, message: string) => {
      ok = false;
      ctx.addIssue({ code: "custom", path: [path], message });
    };
    if (!flight) issue("flightNumber", "Please enter your flight number");
    else if (!isValidFlightNumber(flight)) issue("flightNumber", "Please enter a flight number like EK 544");
    const ms = /^\d{4}-\d{2}-\d{2}T/.test(at) ? Date.parse(at) : NaN;
    if (!at) issue("arrivalAt", "Please enter your arrival date and time");
    else if (Number.isNaN(ms)) issue("arrivalAt", "Must be an ISO date-time");
    else if (ms < Date.parse(ARRIVAL_WINDOW.from) || ms > Date.parse(ARRIVAL_WINDOW.to)) issue("arrivalAt", "Please check the arrival date");
    if (!ok) return z.NEVER;
    return { flightNumber: flight, arrivalAt: new Date(ms).toISOString() };
  });
export type ArrivalBody = z.infer<typeof arrivalSchema>;

const optUrl = z
  .string()
  .trim()
  .max(2000)
  .nullish()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^https?:\/\//i.test(v), "Must be an http(s) URL");
const coordinate = (min: number, max: number, label: string) =>
  z
    .number({ message: `${label} must be a number` })
    .min(min, `${label} must be between ${min} and ${max}`)
    .max(max, `${label} must be between ${min} and ${max}`)
    .nullish()
    .transform((v) => v ?? null);

const hotelFields = {
  name: z.string().trim().min(1, "Name is required").max(200),
  address: optText,
  mapUrl: optUrl,
  latitude: coordinate(-90, 90, "Latitude"),
  longitude: coordinate(-180, 180, "Longitude"),
  phone: z.string().trim().max(40).nullish().transform((v) => (v ? v : null)),
};
const bothOrNeither = (h: { latitude?: number | null; longitude?: number | null }) =>
  (h.latitude == null) === (h.longitude == null);
const coordinatesMessage = { message: "Enter both latitude and longitude, or neither", path: ["longitude"] };

export const hotelCreateSchema = z.object(hotelFields).refine(bothOrNeither, coordinatesMessage);
export type HotelCreateInput = z.infer<typeof hotelCreateSchema>;

export const hotelPatchSchema = z
  .object(hotelFields)
  .partial()
  .refine((h) => h.latitude === undefined || h.longitude === undefined || bothOrNeither(h), coordinatesMessage);
export type HotelPatchInput = z.infer<typeof hotelPatchSchema>;

export const loginSchema = z.object({
  lastName: z.string().trim().min(1, "Please enter your last name").max(100),
  phoneLast4: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Please enter the last 4 digits of your phone number"),
});

export const notifySchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120),
  body: z.string().trim().min(1, "Message is required").max(1000),
  url: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || v.startsWith("/") || /^https?:\/\//i.test(v), "Must be a path like /schedule or an http(s) URL"),
  /** Guest tags to send to; empty / omitted = everyone. Each tag must be on at least one guest (checked by broadcast()). */
  audience: z
    .array(z.string().trim().min(1, "Tags can't be empty").max(50), "Audience must be a list of guest tags")
    .max(50)
    .default([])
    .transform((tags) => [...new Set(tags.map((t) => t.toLowerCase()))]),
});

export const pushSubscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(2000),
    expirationTime: z.number().nullish(),
    keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  }),
});

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2000) });

// ---------------------------------------------------------------------------------------------
// Guest upsert procedure (POST /api/admin/guests/upsert). One flat object per guest; every field is a named
// parameter. Omitted = unchanged (default for a new guest); null = clear. Unknown fields are rejected.

/** Text field that may be cleared: trimmed, blank/null → null; omitted stays undefined. */
const clearableText = (max: number, label: string) =>
  z
    .string({ message: `${label} must be text or null` })
    .trim()
    .max(max, `${label} is too long`)
    .nullable()
    .transform((v) => (v ? v : null))
    .optional();
const clearableBool = (label: string) =>
  z.boolean({ message: `${label} must be true or false (yes / no)` }).nullable().optional();
const clearableDate = (label: string) =>
  z
    .string({ message: `${label} must be a date like 2026-12-08` })
    .trim()
    .nullable()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), `${label} must be a date like 2026-12-08`)
    .optional();

export const MAX_UPSERT_GUESTS = 500;

export const guestUpsertItemSchema = z
  .object({
    id: z
      .string({ message: "id must be a guest id" })
      .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "id must be a guest id")
      .optional(),
    firstName: z.string({ message: "First name must be text" }).trim().min(1, "First name can't be empty").max(100, "First name is too long").optional(),
    lastName: z
      .string({ message: "Last name must be text" })
      .trim()
      .min(1, "Last name can't be empty")
      .max(100, "Last name is too long")
      .refine((v) => normalizeLastName(v) !== "", "Last name must contain letters")
      .optional(),
    phone: z
      .string({ message: "Phone must be text" })
      .trim()
      .max(40, "Phone is too long")
      .refine((p) => digitsOnly(p).length >= 4, "Phone must contain at least 4 digits")
      .optional(),
    role: z.enum(["guest", "admin"], { message: 'Role must be "guest" or "admin"' }).optional(),
    tags: z
      .array(z.string({ message: "Each tag must be text" }).trim().min(1, "Tags can't be empty").max(50, "A tag is too long"), {
        message: "Tags must be a list of words",
      })
      .max(50, "Too many tags")
      .nullable()
      .transform((tags) => [...new Set((tags ?? []).map((t) => t.toLowerCase()))])
      .optional(),
    hotelName: clearableText(200, "Hotel"),
    stayingOnProperty: clearableBool("stayingOnProperty"),
    roomNumber: clearableText(100, "Room number"),
    roommates: clearableText(2000, "Roommates"),
    checkIn: clearableDate("Check-in"),
    checkOut: clearableDate("Check-out"),
    notes: clearableText(2000, "Notes"),
    partyName,
    partySize,
    extraBed: clearableBool("extraBed"),
  })
  .strict();
export type GuestUpsertItem = z.infer<typeof guestUpsertItemSchema>;

export const guestUpsertBodySchema = z
  .object({
    guests: z
      .array(z.unknown(), { message: "guests must be a list of guest objects" })
      .min(1, "Send at least one guest")
      .max(MAX_UPSERT_GUESTS, `At most ${MAX_UPSERT_GUESTS} guests per request`),
    dryRun: z.boolean({ message: "dryRun must be true or false" }).optional(),
  })
  .strict();

/** Admin API token creation. */
export const apiTokenCreateSchema = z.object({
  name: z.string({ message: "Name is required" }).trim().min(1, "Name is required").max(100, "Name is too long"),
});
