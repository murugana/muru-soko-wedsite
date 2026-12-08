/** zod schemas for API input. */
import { FLOOR_NEEDS, type FloorNeed } from "@/lib/types";
import { z } from "zod";
import { EVENT_CATEGORIES } from "@/lib/types";
import { isValidFlightNumber, normalizeFlightNumber, normalizePartyName, parseArrivalAt } from "@/lib/arrival";
import { MAX_PARTY_PEOPLE } from "@/lib/party-counts";
import siteJson from "../../content/site.json";
import {
  ADMIN_TEST_AUDIENCE,
  EVENT_INVITATION_KEYS,
  INVITATION_KEYS,
  normalizeInvitations,
  unknownInvitationMessage,
} from "@/lib/invitations";
import { digitsOnly, normalizeLastName } from "./normalize";

/** The "manager" role was called "viewer" until Dec 2026: the old name is still accepted and saved as "manager". */
function legacyRole<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (v === "viewer" ? "manager" : v), schema);
}

/** Wall-clock arrival times without a zone are read in the wedding time zone (content/site.json `timezone`, IST). */
export const WEDDING_TIME_ZONE: string = siteJson.timezone;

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
/** A guest's invitation keys: each must be on content/invitations.json (lower-cased, de-duplicated). */
const invitationList = z
  .array(z.string({ message: "Each invitation must be text" }).trim().min(1, "Invitations can't be empty").max(50, "An invitation is too long"), {
    message: "Invitations must be a list of invitation keys",
  })
  .max(50, "Too many invitations")
  .transform((keys) => normalizeInvitations(keys))
  .superRefine((keys, ctx) => {
    const unknown = keys.filter((k) => !INVITATION_KEYS.includes(k));
    if (unknown.length) ctx.addIssue({ code: "custom", message: unknownInvitationMessage(unknown) });
  });

export const EVENT_AUDIENCE_REQUIRED = "Choose at least one invitation";
/**
 * An event's audience: at least one invitation key (no implicit "everyone"). `admin-test` (admin Test tab events,
 * admins only) is allowed too.
 */
const eventAudience = z
  .array(z.string({ message: "Each invitation must be text" }).trim().min(1).max(50), { message: "Audience must be a list of invitation keys" })
  .max(50)
  .transform((keys) => normalizeInvitations(keys))
  .superRefine((keys, ctx) => {
    if (keys.length === 0) return void ctx.addIssue({ code: "custom", message: EVENT_AUDIENCE_REQUIRED });
    const unknown = keys.filter((k) => !EVENT_INVITATION_KEYS.includes(k) && k !== ADMIN_TEST_AUDIENCE);
    if (unknown.length) ctx.addIssue({ code: "custom", message: unknownInvitationMessage(unknown, EVENT_INVITATION_KEYS) });
  });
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
  audience: eventAudience,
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
  audience: eventAudience.optional(),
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
    /** The room-list room (its label); null = not roomed. */
    room: z.string().trim().max(20).nullish().transform((v) => (v ? v : null)),
    checkIn: ymd,
    checkOut: ymd,
    notes: optText,
  })
  .partial();

/** Party name: trimmed, inner spaces collapsed; blank → null. Missing → undefined (unchanged on PATCH). */
const partyName = z.string().max(200, "Party name is too long").nullable().transform(normalizePartyName).optional();
export const MAX_PARTY_SIZE = MAX_PARTY_PEOPLE;
/** Adults / kids in the party (0–50 each); the rules: resolvePartyCounts. */
const partyCount = (label: string, field: string) =>
  z
    .number({ message: `Number of ${label} (${field}) must be a whole number` })
    .int(`Number of ${label} must be a whole number`)
    .min(0, `Number of ${label} can't be negative`)
    .max(MAX_PARTY_SIZE, `Number of ${label} must be at most ${MAX_PARTY_SIZE}`)
    .nullable()
    .optional();
const partyAdults = partyCount("adults", "partyAdults");
const partyKids = partyCount("kids", "partyKids");

export const guestCreateSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  /** null = a guest who won't log in (e.g. a child). */
  phone: phone.nullable(),
  role: legacyRole(z.enum(["guest", "manager", "admin"])).default("guest"),
  invitations: invitationList.optional(),
  /** @deprecated alias of `invitations`. */
  tags: invitationList.optional(),
  partyName,
  partyAdults,
  partyKids,
  kid: z.boolean().optional(),
  accommodation: accommodationSchema.default({}),
}).transform(({ tags, ...g }) => ({ ...g, invitations: g.invitations ?? tags ?? [] }));
export type GuestCreateInput = z.infer<typeof guestCreateSchema>;

export const guestPatchSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phone: phone.nullable().optional(),
  role: legacyRole(z.enum(["guest", "manager", "admin"])).optional(),
  invitations: invitationList.optional(),
  /** @deprecated alias of `invitations`. */
  tags: invitationList.optional(),
  partyName,
  partyAdults,
  partyKids,
  kid: z.boolean().optional(),
  accommodation: accommodationSchema.optional(),
}).transform(({ tags, ...g }) => ({ ...g, invitations: g.invitations ?? tags }));
export type GuestPatchInput = z.infer<typeof guestPatchSchema>;

/** Arrival times must fall in this window (UTC) — catches typos like the wrong year. */
export const ARRIVAL_WINDOW = { from: "2026-01-01T00:00:00Z", to: "2027-12-31T23:59:59Z" } as const;

/** Arrival time within ARRIVAL_WINDOW (UTC ms) — false for typos like the wrong year. */
export const inArrivalWindow = (ms: number) => ms >= Date.parse(ARRIVAL_WINDOW.from) && ms <= Date.parse(ARRIVAL_WINDOW.to);

/** Who an arrival answer is for: guest ids in the saver's party (themself included or not), or "unanswered" = the
 *  saver plus every member without an answer yet. Omitted = just the saver. */
export type ArrivalApplyTo = string[] | "unanswered";

export type ArrivalBody = (
  | { selfArranged: boolean }
  | { flightNumber: string; arrivalAt: string }
  | { flightNumber: null; arrivalAt: null }
) & { applyTo?: ArrivalApplyTo };

/**
 * PUT /api/me/arrival: flight number + landing time (UTC ISO), both null to clear, or `{ selfArranged: true|false }`
 * ("We'll get there ourselves"; can't be combined with a flight). `applyTo`: who in the party it is for.
 */
export const arrivalSchema = z
  .object({
    flightNumber: z.string().max(40).nullish(),
    arrivalAt: z.string().trim().max(60).nullish(),
    selfArranged: z.boolean({ message: "selfArranged must be true or false" }).optional(),
    applyTo: z
      .union([z.literal("unanswered"), z.array(z.string().uuid("applyTo must list guest ids")).min(1, "Pick at least one person").max(100)])
      .optional(),
  })
  .transform((v, ctx): ArrivalBody => {
    const flight = v.flightNumber ? normalizeFlightNumber(v.flightNumber) : "";
    const at = v.arrivalAt ?? "";
    const applyTo = v.applyTo === undefined ? {} : { applyTo: Array.isArray(v.applyTo) ? [...new Set(v.applyTo)] : v.applyTo };
    if (v.selfArranged !== undefined) {
      if (flight || at) {
        ctx.addIssue({ code: "custom", path: ["selfArranged"], message: "Send either a flight or selfArranged, not both" });
        return z.NEVER;
      }
      return { selfArranged: v.selfArranged, ...applyTo };
    }
    if (!flight && !at) return { flightNumber: null, arrivalAt: null, ...applyTo };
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
    else if (!inArrivalWindow(ms)) issue("arrivalAt", "Please check the arrival date");
    if (!ok) return z.NEVER;
    return { flightNumber: flight, arrivalAt: new Date(ms).toISOString(), ...applyTo };
  });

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
  venueTravel: z.string().trim().max(300).nullish().transform((v) => (v ? v : null)),
  venueDirectionsUrl: optUrl,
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
  /**
   * Invitation keys to send to (exact match on guests' keys; `none` = guests with no invitation set). Required, at
   * least one — there is no implicit "everyone" (checked by broadcast(), which also rejects unknown keys).
   */
  audience: z
    .array(z.string().trim().min(1, "Invitations can't be empty").max(50), {
      message: "Audience must be a list of invitation keys — pick at least one invitation (or “none”) to send to",
    })
    .max(50)
    .transform((keys) => normalizeInvitations(keys)),
});

/** POST /api/admin/notify/arrival-reminder. Omitted title/body → defaults from content/ui.json. */
export const arrivalReminderSchema = z
  .object({
    title: z.string({ message: "Title must be text" }).trim().min(1, "Title can't be empty").max(120, "Title is too long").optional(),
    body: z.string({ message: "Message must be text" }).trim().min(1, "Message can't be empty").max(1000, "Message is too long").optional(),
    dryRun: z.boolean({ message: "dryRun must be true or false" }).optional(),
  })
  .strict();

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

/** A flight number parameter (normalised: "ek544" → "EK 544"); null clears it. */
const flightParam = (label: string) =>
  z
    .string({ message: `${label} must be a flight number like EK 544, or null` })
    .max(40, `${label} is too long`)
    .nullable()
    .transform((v) => (v && v.trim() ? normalizeFlightNumber(v) : null))
    .refine((v) => v === null || isValidFlightNumber(v), `${label} must be a flight number like EK 544`)
    .optional();
/** A date + time parameter: wedding-zone wall clock ("2026-12-11 10:00") or an ISO instant → UTC ISO; null clears. */
const dateTimeParam = (label: string, what: string) =>
  z
    .string({ message: `${label} must be a date and time like 2026-12-11 10:00 (IST), or null` })
    .max(60, `${label} is too long`)
    .nullable()
    .transform((v, ctx) => {
      if (v === null || !v.trim()) return null;
      const iso = parseArrivalAt(v, WEDDING_TIME_ZONE);
      if (!iso) {
        ctx.addIssue({ code: "custom", message: `${label} must be a date and time like 2026-12-11 10:00 (IST) or an ISO date-time` });
        return z.NEVER;
      }
      if (!inArrivalWindow(Date.parse(iso))) {
        ctx.addIssue({ code: "custom", message: `${label}: please check the ${what} date` });
        return z.NEVER;
      }
      return iso;
    })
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
    /** null = no phone: a guest who won't log in (e.g. a child). */
    phone: z
      .string({ message: "Phone must be text" })
      .trim()
      .max(40, "Phone is too long")
      .refine((p) => digitsOnly(p).length >= 4, "Phone must contain at least 4 digits")
      .nullable()
      .optional(),
    role: legacyRole(z.enum(["guest", "manager", "admin"], { message: 'Role must be "guest", "manager" or "admin"' })).optional(),
    invitations: invitationList.nullable().transform((v) => v ?? []).optional(),
    /** @deprecated legacy alias of `invitations` (merged into it below; sending both is an error). */
    tags: invitationList.nullable().transform((v) => v ?? []).optional(),
    hotelName: clearableText(200, "Hotel"),
    stayingOnProperty: clearableBool("stayingOnProperty"),
    room: clearableText(20, "Room"),
    checkIn: clearableDate("Check-in"),
    checkOut: clearableDate("Check-out"),
    notes: clearableText(2000, "Notes"),
    partyName,
    partyAdults,
    partyKids,
    arrivalFlight: z
      .string({ message: "arrivalFlight must be a flight number like EK 544, or null" })
      .max(40, "arrivalFlight is too long")
      .nullable()
      .transform((v) => (v && v.trim() ? normalizeFlightNumber(v) : null))
      .refine((v) => v === null || isValidFlightNumber(v), "arrivalFlight must be a flight number like EK 544")
      .optional(),
    arrivalAt: z
      .string({ message: "arrivalAt must be a date and time like 2026-12-08 03:05 (IST), or null" })
      .max(60, "arrivalAt is too long")
      .nullable()
      .transform((v, ctx) => {
        if (v === null || !v.trim()) return null;
        const iso = parseArrivalAt(v, WEDDING_TIME_ZONE);
        if (!iso) {
          ctx.addIssue({ code: "custom", message: "arrivalAt must be a date and time like 2026-12-08 03:05 (IST) or an ISO date-time" });
          return z.NEVER;
        }
        if (!inArrivalWindow(Date.parse(iso))) {
          ctx.addIssue({ code: "custom", message: "arrivalAt: please check the arrival date" });
          return z.NEVER;
        }
        return iso;
      })
      .optional(),
    arrivalSelfArranged: clearableBool("arrivalSelfArranged"),
    kid: clearableBool("kid"),
    floorNeed: z
      .string({ message: `floorNeed must be one of: ${FLOOR_NEEDS.join(", ")} (or null)` })
      .trim()
      .toLowerCase()
      .nullable()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || (FLOOR_NEEDS as readonly string[]).includes(v), `floorNeed must be one of: ${FLOOR_NEEDS.join(", ")} (or null)`)
      .transform((v) => v as FloorNeed | null)
      .optional(),
    separateBeds: clearableBool("separateBeds"),
    roomsWith: z
      .union([z.string().max(2000, "roomsWith is too long"), z.array(z.string().max(200, "roomsWith: a name is too long")).max(20, "roomsWith: at most 20 guests")], {
        message: "roomsWith must be a list of guests (ids or full names), or null",
      })
      .nullable()
      .transform((v) => {
        const list = v === null ? [] : typeof v === "string" ? v.split(/[,;]/) : v;
        const out: string[] = [];
        for (const s of list.map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean)) if (!out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
        return out;
      })
      .optional(),
    arrivalAlsoFor: z
      .array(z.string().trim().min(1).max(200, "arrivalAlsoFor: a name is too long"), { message: "arrivalAlsoFor must be a list of guests (ids or full names)" })
      .max(50, "arrivalAlsoFor: at most 50 guests")
      .optional(),
    noHotel: clearableBool("noHotel"),
    attending: z
      .union([z.string().max(2000, "attending is too long"), z.array(z.string().max(100, "attending: an event is too long")).max(50, "attending: at most 50 events")], {
        message: "attending must be a list of events (slugs or ids), [] for none, or null (not answered)",
      })
      .nullable()
      .transform((v) => {
        if (v === null) return null;
        const list = typeof v === "string" ? v.split(/[,;]/) : v;
        return [...new Set(list.map((x) => x.trim().toLowerCase()).filter(Boolean))];
      })
      .optional(),
    needsTransport: clearableBool("needsTransport"),
    needsReturnTransport: clearableBool("needsReturnTransport"),
    leaveAt: dateTimeParam("leaveAt", "leaving"),
    departureFlight: flightParam("departureFlight"),
    departureAt: dateTimeParam("departureAt", "departure"),
  })
  .strict()
  .superRefine((g, ctx) => {
    if (g.noHotel === true && ((typeof g.hotelName === "string" && g.hotelName.trim()) || g.stayingOnProperty === true))
      ctx.addIssue({ code: "custom", path: ["noHotel"], message: "noHotel can't be sent with a hotel (hotelName / stayingOnProperty)" });
    if (g.invitations !== undefined && g.tags !== undefined)
      ctx.addIssue({ code: "custom", path: ["tags"], message: "Send invitations (tags is its old name), not both" });
  })
  .transform(({ tags, ...g }) => (tags !== undefined && g.invitations === undefined ? { ...g, invitations: tags } : g));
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

// ---------------------------------------------------------------------------------------------
// Support requests (/support, admin → Support)

const supportText = (field: string, max: number) =>
  z
    .string({ message: `${field} is required` })
    .transform((s) => s.trim())
    .pipe(z.string().min(1, `${field} is required`).max(max, `${field} must be at most ${max} characters`));

/** POST /api/support: a new request. */
export const supportRequestSchema = z.object({ subject: supportText("Subject", 120), message: supportText("Message", 4000) }).strict();
/** POST /api/support/:id/messages and /api/admin/support/:id/messages. */
export const supportMessageSchema = z.object({ body: supportText("Message", 4000) }).strict();
/** POST /api/admin/support/:id/resolve: the resolution message is required. */
export const supportResolveSchema = z.object({ resolution: supportText("Resolution message", 4000) }).strict();
/** POST /api/admin/support/:id/assign */
export const supportAssignSchema = z.object({ assigneeId: z.string().uuid("Choose an admin or manager") }).strict();
/** GET /api/admin/support?status= */
export const supportStatusSchema = z.enum(["open", "resolved", "all"]).default("all");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Route ids: anything that isn't a UUID is simply not found (Postgres would reject it). */
export const isUuid = (s: string): boolean => UUID_RE.test(s);

/**
 * The profile answers a guest gives for themselves or anyone in their party (/party, /welcome, the add form). One
 * key per question in src/components/profile-questions.tsx (`hotelName` goes with `stay: "hotel"`); a build-time check
 * there keeps the two lists equal.
 */
const profileAnswersShape = {
  stay: z.enum(["resort", "hotel", "none"], { message: "stay must be resort, hotel or none" }).nullable().optional(),
  hotelName: z.string().trim().min(1).max(200).optional(),
  attending: z
    .array(z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "attending must be event ids"))
    .max(50)
    .nullable()
    .optional(),
  needsTransport: z.boolean().nullable().optional(),
  needsReturnTransport: z.boolean().nullable().optional(),
};
/** The answer parameters, one per profile question ("hotelName" is part of "stay"). */
export type ProfileAnswerKey = Exclude<keyof typeof profileAnswersShape, "hotelName">;
export type ProfileAnswers = { [K in keyof typeof profileAnswersShape]?: z.infer<(typeof profileAnswersShape)[K]> };
const hotelNeedsName = (b: { stay?: string | null; hotelName?: string }, ctx: z.RefinementCtx) => {
  if (b.stay === "hotel" && !b.hotelName) ctx.addIssue({ code: "custom", path: ["hotelName"], message: "Pick a hotel" });
};

/** PATCH /api/me/party/:id — a party member's answers (and, for members who can't log in, their name / kid). */
export const partyMemberPatchSchema = z
  .object({
    ...profileAnswersShape,
    firstName: z.string().trim().min(1, "First name is required").max(100).optional(),
    lastName: z.string().trim().min(1, "Last name is required").max(100).optional(),
    kid: z.boolean().optional(),
  })
  .strict()
  .superRefine(hotelNeedsName);
export type PartyMemberPatch = z.infer<typeof partyMemberPatchSchema>;

/** POST /api/me/party — add someone to the guest's party (no phone = can't log in). */
export const partyMemberAddSchema = z
  .object({
    firstName: z.string().trim().min(1, "First name is required").max(100),
    lastName: z.string().trim().min(1, "Last name is required").max(100),
    kid: z.boolean().optional(),
    // Their answers: copied from the adder ("Same as …") or set in the add form.
    ...profileAnswersShape,
    phone: z
      .string()
      .trim()
      .max(40)
      .nullish()
      .transform((v) => (v ? v : null))
      .refine((p) => p === null || digitsOnly(p).length >= 4, "Phone must contain at least 4 digits"),
  })
  .strict()
  .superRefine(hotelNeedsName);
export type PartyMemberAdd = z.infer<typeof partyMemberAddSchema>;

/**
 * PUT /api/me/departure — when they need to leave (leaveAt) and, optionally, their return flight (departureFlight +
 * departureAt, both or neither). Times are IST wall clock ("2026-12-11T10:00") or ISO; null clears. `applyTo`: guest
 * ids in the saver's party (themself or not); omitted = just the saver.
 */
export const departureSchema = z
  .object({
    leaveAt: dateTimeParam("leaveAt", "leaving"),
    departureFlight: flightParam("departureFlight"),
    departureAt: dateTimeParam("departureAt", "departure"),
    applyTo: z.array(z.string().uuid("applyTo must list guest ids")).min(1, "Pick at least one person").max(100).optional(),
  })
  .strict()
  .superRefine((b, ctx) => {
    if (b.departureFlight && !b.departureAt) ctx.addIssue({ code: "custom", path: ["departureAt"], message: "Please enter when your flight leaves" });
    if (b.departureAt && !b.departureFlight) ctx.addIssue({ code: "custom", path: ["departureFlight"], message: "Please enter your flight number" });
  });
export type DepartureBody = z.infer<typeof departureSchema>;

/** A sign-up code: 4–20 letters / digits (stored upper case; matched ignoring case, spaces and dashes). */
export const signupCodeText = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]+/g, "").toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{4,20}$/, "A code is 4 to 20 letters or digits"));

/** Admin → new sign-up code. No `code` = a random one. */
export const signupCodeCreateSchema = z
  .object({
    code: signupCodeText.optional(),
    label: z.string().trim().max(100).nullish().transform((v) => (v ? v : null)),
    invitations: invitationList.optional(),
  })
  .strict();
export type SignupCodeCreate = z.infer<typeof signupCodeCreateSchema>;

export const signupCodePatchSchema = z
  .object({
    label: z.string().trim().max(100).nullish().transform((v) => (v ? v : null)),
    invitations: invitationList,
    active: z.boolean(),
  })
  .partial()
  .strict();
export type SignupCodePatch = z.infer<typeof signupCodePatchSchema>;

/** /join: a sign-up code + who they are + a name for their (new) party. */
export const joinSchema = z
  .object({
    code: z.string().trim().min(1, "Please enter your sign-up code").max(40),
    firstName: z.string().trim().min(1, "Please enter your first name").max(100),
    lastName: z.string().trim().min(1, "Please enter your last name").max(100),
    phone: z
      .string()
      .trim()
      .max(40)
      .refine((p) => digitsOnly(p).length >= 7, "Please enter your phone number with country code"),
    partyName: z.string().trim().min(1, "Please name your party").max(100),
  })
  .strict();
export type JoinInput = z.infer<typeof joinSchema>;
