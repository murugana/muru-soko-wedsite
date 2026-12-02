/** zod schemas for API input. */
import { z } from "zod";
import { EVENT_CATEGORIES } from "@/lib/types";
import { digitsOnly } from "./normalize";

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
    notes: optText,
  })
  .partial();

export const guestCreateSchema = z.object({
  firstName: z.string().trim().min(1, "First name is required").max(100),
  lastName: z.string().trim().min(1, "Last name is required").max(100),
  phone,
  role: z.enum(["guest", "admin"]).default("guest"),
  tags: tagList.default([]),
  accommodation: accommodationSchema.default({}),
});
export type GuestCreateInput = z.infer<typeof guestCreateSchema>;

export const guestPatchSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  lastName: z.string().trim().min(1).max(100).optional(),
  phone: phone.optional(),
  role: z.enum(["guest", "admin"]).optional(),
  tags: tagList.optional(),
  accommodation: accommodationSchema.optional(),
});
export type GuestPatchInput = z.infer<typeof guestPatchSchema>;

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
});

export const pushSubscribeSchema = z.object({
  subscription: z.object({
    endpoint: z.string().url().max(2000),
    expirationTime: z.number().nullish(),
    keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
  }),
});

export const pushUnsubscribeSchema = z.object({ endpoint: z.string().min(1).max(2000) });

export const importSchema = z.object({ csv: z.string().min(1, "CSV is empty").max(2_000_000) });
