/**
 * Shared domain types — the contract between frontend and backend.
 * Both sides import from here. Change only with care: update docs/ARCHITECTURE.md too.
 * All timestamps crossing the API are ISO-8601 strings in UTC (e.g. "2026-12-10T02:00:00.000Z").
 */

export const EVENT_CATEGORIES = ["wedding", "social", "games", "logistics"] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** Lower number = higher priority for the "next event" hero. Wedding events win over games/social. */
export const CATEGORY_PRIORITY: Record<EventCategory, number> = {
  wedding: 0,
  social: 1,
  games: 2,
  logistics: 3,
};

export const CATEGORY_LABEL: Record<EventCategory, string> = {
  wedding: "Wedding",
  social: "Social",
  games: "Games & Activities",
  logistics: "Logistics",
};

export type Role = "guest" | "admin";

export interface WeddingEvent {
  id: string;
  slug: string;
  title: string;
  description: string;
  category: EventCategory;
  venueName: string;
  venueAddress: string | null;
  mapUrl: string | null;
  /** True if the event happens at the wedding resort (Fortune Beach Resort, ECR Chennai). */
  onProperty: boolean;
  startsAt: string;
  endsAt: string | null;
  dressCode: string | null;
  /** Guest tags allowed to see this event. Empty array = everyone. */
  audience: string[];
  /** Minutes before startsAt to push a reminder. null = no reminder. */
  reminderMinutesBefore: number | null;
  reminderSentAt: string | null;
  published: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Payload for creating/updating an event (admin). */
export type EventInput = Omit<
  WeddingEvent,
  "id" | "reminderSentAt" | "createdAt" | "updatedAt" | "slug"
> & { slug?: string };

/** A hotel guests stay at (admin-managed, table `hotels`). */
export interface Hotel {
  id: string;
  name: string;
  address: string | null;
  /** Google Maps link. */
  mapUrl: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
}

/** Admin view of a hotel. */
export interface HotelRecord extends Hotel {
  /** Number of guests linked to this hotel. */
  guests: number;
}

export type HotelInput = Omit<Hotel, "id">;

export interface Accommodation {
  /** Links the guest to a hotel by name (unknown names create a bare hotel). */
  hotelName: string | null;
  /** Details of that hotel (read-only here; edit them in the admin Hotels tab). */
  hotel?: Hotel | null;
  /** True if staying at the wedding resort itself. */
  stayingOnProperty: boolean;
  roomNumber: string | null;
  roommates: string | null;
  checkIn: string | null; // YYYY-MM-DD
  checkOut: string | null; // YYYY-MM-DD
  notes: string | null;
}

/** What the logged-in user sees about themselves (GET /api/me). Never includes the full phone number. */
export interface GuestProfile {
  id: string;
  firstName: string;
  lastName: string;
  role: Role;
  tags: string[];
  accommodation: Accommodation;
}

/** Admin view of a guest (includes phone). */
export interface GuestRecord extends GuestProfile {
  phone: string;
  createdAt: string;
  lastLoginAt: string | null;
  pushSubscriptions: number;
}

export type GuestInput = {
  firstName: string;
  lastName: string;
  phone: string;
  role?: Role;
  tags?: string[];
  accommodation?: Partial<Omit<Accommodation, "hotel">>;
};

export interface BroadcastNotification {
  id: string;
  title: string;
  body: string;
  url: string | null;
  /** "broadcast" = sent by an admin; "reminder" = automatic event reminder; "event-update" = event changed. */
  kind: "broadcast" | "reminder" | "event-update";
  eventId: string | null;
  sentAt: string;
  recipients: number;
}

/** JSON payload delivered via Web Push to the service worker (public/sw.js). */
export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
}

export interface ApiError {
  error: string;
  /** Optional field-level validation messages. */
  issues?: Record<string, string>;
}
