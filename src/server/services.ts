/**
 * Server-side data access used by React Server Components (frontend) and API routes (backend).
 * OWNER: backend agent. The exported function NAMES and SIGNATURES are a contract with the frontend.
 */
import "server-only";
import { cookies } from "next/headers";
import { cache as perRequest } from "react";
import type { BroadcastNotification, GuestProfile, GuestRecord, HotelRecord, WeddingEvent } from "@/lib/types";
import { SESSION_COOKIE, getGuestFromCookieValue } from "./auth";
import { getEventByIdDb, getEventBySlugDb, listAllEventsDb, listEventsForGuestDb } from "./events";
import { listGuestsDb } from "./guests";
import { listHotelsDb } from "./hotels";
import { listAllNotifications, listNotificationsForGuest } from "./notifications";
import { cached } from "./cache";
import { effectiveInvitations, knownInvitations } from "@/lib/invitations";

/** Cache id for invitation-filtered events: guests with the same role and effective invitations see the same list. */
export function audienceKey(guest: Pick<GuestProfile, "role" | "invitations">): string {
  return `${guest.role}|${[...effectiveInvitations(guest.invitations)].sort().join(",")}`;
}

/**
 * Returns the logged-in guest from the session cookie, or null. The guest record comes through the
 * version-checked cache (fresh whenever the guests table changed). Deduped within one render, so a layout
 * and page asking in the same request cost one lookup.
 */
export const getCurrentGuest = perRequest(async (): Promise<GuestProfile | null> => {
  const store = await cookies();
  return getGuestFromCookieValue(store.get(SESSION_COOKIE)?.value);
});

/** Published events this guest is invited to, sorted by startsAt asc. Admins see all published. */
export async function listEventsForGuest(guest: GuestProfile): Promise<WeddingEvent[]> {
  return cached("guestEvents", audienceKey(guest), () => listEventsForGuestDb(guest));
}

/** All events incl. unpublished, sorted by startsAt asc (admin). */
export async function listAllEvents(): Promise<WeddingEvent[]> {
  return cached("allEvents", "all", () => listAllEventsDb());
}

export async function getEventById(id: string): Promise<WeddingEvent | null> {
  return getEventByIdDb(id);
}

/** All guests (admin). */
export async function listGuests(): Promise<GuestRecord[]> {
  return cached("allGuests", "all", () => listGuestsDb());
}

export async function listHotels(): Promise<HotelRecord[]> {
  return cached("allHotels", "all", () => listHotelsDb());
}

/**
 * Most recent notifications first (guest inbox + admin history).
 * Pass `guest` (optional, backward-compatible extension) to filter to notifications addressed to that guest's
 * audience; without it all notifications are returned (admin history).
 */
export async function listNotifications(limit = 50, guest?: GuestProfile): Promise<BroadcastNotification[]> {
  return guest
    ? // Per guest: notifications can be addressed to specific guests (recipient_guest_ids), not only by audience.
      cached("guestNotifications", `${guest.id}|${guest.role}|${knownInvitations(guest.invitations).join(",")}|${limit}`, () => listNotificationsForGuest(guest, limit))
    : cached("allNotifications", String(limit), () => listAllNotifications(limit));
}

/** Extra (not in the original contract): look up an event by slug, or null. */
export async function getEventBySlug(slug: string): Promise<WeddingEvent | null> {
  return getEventBySlugDb(slug);
}
