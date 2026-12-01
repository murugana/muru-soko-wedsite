/**
 * Server-side data access used by React Server Components (frontend) and API routes (backend).
 * OWNER: backend agent. The exported function NAMES and SIGNATURES are a contract with the frontend.
 */
import "server-only";
import { cookies } from "next/headers";
import type { BroadcastNotification, GuestProfile, GuestRecord, WeddingEvent } from "@/lib/types";
import { SESSION_COOKIE, getGuestFromCookieValue } from "./auth";
import { getEventByIdDb, getEventBySlugDb, listAllEventsDb, listEventsForGuestDb } from "./events";
import { listGuestsDb } from "./guests";
import { listAllNotifications, listNotificationsForGuest } from "./notifications";

/** Returns the logged-in guest from the session cookie, or null. Re-reads the guest from the DB. */
export async function getCurrentGuest(): Promise<GuestProfile | null> {
  const store = await cookies();
  return getGuestFromCookieValue(store.get(SESSION_COOKIE)?.value);
}

/** Published events visible to this guest (audience-filtered), sorted by startsAt asc. Admins see all published. */
export async function listEventsForGuest(guest: GuestProfile): Promise<WeddingEvent[]> {
  return listEventsForGuestDb(guest);
}

/** All events incl. unpublished, sorted by startsAt asc (admin). */
export async function listAllEvents(): Promise<WeddingEvent[]> {
  return listAllEventsDb();
}

export async function getEventById(id: string): Promise<WeddingEvent | null> {
  return getEventByIdDb(id);
}

/** All guests (admin). */
export async function listGuests(): Promise<GuestRecord[]> {
  return listGuestsDb();
}

/**
 * Most recent notifications first (guest inbox + admin history).
 * Pass `guest` (optional, backward-compatible extension) to filter to notifications addressed to that guest's
 * audience; without it all notifications are returned (admin history).
 */
export async function listNotifications(limit = 50, guest?: GuestProfile): Promise<BroadcastNotification[]> {
  return guest ? listNotificationsForGuest(guest, limit) : listAllNotifications(limit);
}

/** Extra (not in the original contract): look up an event by slug, or null. */
export async function getEventBySlug(slug: string): Promise<WeddingEvent | null> {
  return getEventBySlugDb(slug);
}
