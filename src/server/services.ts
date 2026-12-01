/**
 * Server-side data access used by React Server Components (frontend) and API routes (backend).
 * OWNER: backend agent. The exported function NAMES and SIGNATURES are a contract with the
 * frontend — keep them stable. The bodies below are TEMPORARY STUBS backed by seed fixtures
 * so the frontend can be built in parallel; the backend agent replaces them with real DB code.
 */
import "server-only";
import type {
  BroadcastNotification,
  GuestProfile,
  GuestRecord,
  WeddingEvent,
} from "@/lib/types";
import seedEvents from "@content/seed/events.json";

const now = new Date().toISOString();
const STUB_EVENTS: WeddingEvent[] = seedEvents.map((e, i) => ({
  id: `stub-${i}`,
  slug: e.slug,
  title: e.title,
  description: e.description,
  category: e.category as WeddingEvent["category"],
  venueName: e.venueName,
  venueAddress: (e as { venueAddress?: string }).venueAddress ?? null,
  mapUrl: (e as { mapUrl?: string }).mapUrl ?? null,
  onProperty: e.onProperty,
  startsAt: new Date(e.startsAt).toISOString(),
  endsAt: e.endsAt ? new Date(e.endsAt).toISOString() : null,
  dressCode: e.dressCode ?? null,
  audience: e.audience,
  reminderMinutesBefore: e.reminderMinutesBefore,
  reminderSentAt: null,
  published: true,
  createdAt: now,
  updatedAt: now,
}));

const STUB_GUEST: GuestProfile = {
  id: "stub-guest",
  firstName: "Test",
  lastName: "Guest",
  role: "admin",
  tags: [],
  accommodation: {
    hotelName: "Fortune ECR",
    stayingOnProperty: true,
    roomNumber: "214",
    roommates: "Sample Roommate",
    checkIn: "2026-12-08",
    checkOut: "2026-12-11",
    notes: "Sea-view room (placeholder)",
  },
};

/** Returns the logged-in guest from the session cookie, or null. */
export async function getCurrentGuest(): Promise<GuestProfile | null> {
  return STUB_GUEST;
}

/** Published events visible to this guest (audience-filtered), sorted by startsAt asc. Admins see all published. */
export async function listEventsForGuest(_guest: GuestProfile): Promise<WeddingEvent[]> {
  return STUB_EVENTS;
}

/** All events incl. unpublished, sorted by startsAt asc (admin). */
export async function listAllEvents(): Promise<WeddingEvent[]> {
  return STUB_EVENTS;
}

export async function getEventById(id: string): Promise<WeddingEvent | null> {
  return STUB_EVENTS.find((e) => e.id === id) ?? null;
}

/** All guests (admin). */
export async function listGuests(): Promise<GuestRecord[]> {
  return [];
}

/** Most recent notifications first (guest inbox + admin history). */
export async function listNotifications(_limit = 50): Promise<BroadcastNotification[]> {
  return [];
}
