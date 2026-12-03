/**
 * Server-side data access used by React Server Components (frontend) and API routes (backend).
 * OWNER: backend agent. The exported function NAMES and SIGNATURES are a contract with the frontend.
 */
import "server-only";
import { cookies } from "next/headers";
import { cache as perRequest } from "react";
import type { AdminNotificationPage, BroadcastNotification, GuestProfile, GuestRecord, HotelRecord, NotificationKind, NotificationPage, WeddingEvent } from "@/lib/types";
import { NOTIFICATION_PAGE_SIZE, type NotificationCursor } from "@/lib/notification-feed";
import { SESSION_COOKIE, VIEW_AS_COOKIE, resolveViewer } from "./auth";
import { getEventByIdDb, getEventBySlugDb, listAllEventsDb, listEventsForGuestDb } from "./events";
import { listGuestsDb } from "./guests";
import { listHotelsDb } from "./hotels";
import { listAllNotifications, listNotificationsForGuest, pageNotificationsDb, type NotificationViewer, type StoredNotificationPage } from "./notifications";
import { HttpError } from "./http";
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
export const getViewer = perRequest(async () => {
  const store = await cookies();
  return resolveViewer(store.get(SESSION_COOKIE)?.value, store.get(VIEW_AS_COOKIE)?.value);
});

/**
 * The guest whose pages are shown: the logged-in guest, or — while an admin is viewing as a guest (Admin → Test) —
 * that guest. Admin pages use `getSessionGuest()` (always the real user).
 */
export const getCurrentGuest = async (): Promise<GuestProfile | null> => (await getViewer()).effective;

/** The real logged-in user, ignoring "view as guest". */
export const getSessionGuest = async (): Promise<GuestProfile | null> => (await getViewer()).real;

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

type PageOpts = { kind?: NotificationKind | null; before?: NotificationCursor | null; limit: number };

/** Cache id part for one page: filter + cursor + size. */
const pageKey = (o: PageOpts) => `${o.kind ?? "*"}|${o.before ? `${o.before.sentAt}~${o.before.id}` : "first"}|${o.limit}`;

/**
 * One page of what `viewer`'s inbox shows (incl. recipient lists — strip them before handing it to a guest). Cached
 * per guest + role + invitations + filter + cursor (`guestNotifications`: notifications + guests), the same entry
 * whether the guest reads it or an admin filters by that guest.
 */
function inboxPage(viewer: NotificationViewer, o: PageOpts): Promise<StoredNotificationPage> {
  const who = `${viewer.id}|${viewer.role}|${knownInvitations(viewer.invitations).join(",")}`;
  return cached("guestNotifications", `page|${who}|${pageKey(o)}`, () => pageNotificationsDb({ viewer, ...o }));
}

/** A guest never gets the recipient list (other guests' ids). */
function forGuest(n: StoredNotificationPage["notifications"][number]): BroadcastNotification {
  return { id: n.id, title: n.title, body: n.body, url: n.url, kind: n.kind, eventId: n.eventId, audience: n.audience, sentAt: n.sentAt, recipients: n.recipients };
}

/**
 * The guest's inbox, one page at a time, newest first: every stored notification they can see (same rule as the
 * inbox, `notificationVisibleTo`). `before` = the previous page's `nextCursor`.
 */
export async function listNotificationPage(guest: GuestProfile, o: { before?: NotificationCursor | null; limit?: number } = {}): Promise<NotificationPage> {
  const page = await inboxPage(guest, { before: o.before ?? null, limit: o.limit ?? NOTIFICATION_PAGE_SIZE });
  return { notifications: page.notifications.map(forGuest), nextCursor: page.nextCursor };
}

/**
 * Admin "All notifications": every stored notification (or, with `guestId`, exactly what that guest's inbox shows),
 * optionally one kind, newest first, with the names of targeted recipients (from the cached guest list — no query per
 * row). 404 when `guestId` isn't a guest.
 */
export async function listAdminNotificationPage(o: {
  guestId?: string | null;
  kind?: NotificationKind | null;
  before?: NotificationCursor | null;
  limit?: number;
}): Promise<AdminNotificationPage> {
  const guests = await listGuests();
  const q: PageOpts = { kind: o.kind ?? null, before: o.before ?? null, limit: o.limit ?? NOTIFICATION_PAGE_SIZE };
  let guest: GuestRecord | null = null;
  if (o.guestId) {
    guest = guests.find((g) => g.id === o.guestId) ?? null;
    if (!guest) throw new HttpError(404, "No guest with that id");
  }
  const page = guest ? await inboxPage(guest, q) : await cached("allNotifications", `page|${pageKey(q)}`, () => pageNotificationsDb(q));
  const names = new Map(guests.map((g) => [g.id, `${g.firstName} ${g.lastName}`.trim()]));
  return {
    notifications: page.notifications.map((n) => ({ ...n, recipientNames: n.recipientGuestIds.map((id) => names.get(id) ?? "(removed guest)") })),
    nextCursor: page.nextCursor,
    guest: guest ? { id: guest.id, firstName: guest.firstName, lastName: guest.lastName, role: guest.role } : null,
  };
}

/** Extra (not in the original contract): look up an event by slug, or null. */
export async function getEventBySlug(slug: string): Promise<WeddingEvent | null> {
  return getEventBySlugDb(slug);
}
