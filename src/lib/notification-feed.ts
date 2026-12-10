/**
 * Paging through stored notifications (pure helpers, used by the server and the client islands).
 *
 * Pages are newest first and use a keyset cursor: `(sentAt, id)` of the last notification on the page, encoded as an
 * opaque base64url string. The next page holds the notifications strictly older than it (ties on `sentAt` broken by
 * id), so a page never repeats or skips anything when new notifications arrive in between. `sentAt` in a cursor keeps
 * the database's microseconds. See docs/ARCHITECTURE.md → Notification history.
 */
import type { AdminNotification, BroadcastNotification, NotificationKind } from "./types";
import { type Invitation, INVITATIONS, invitationLabel } from "./invitations";

/** Notifications per page (guest inbox and admin list). */
export const NOTIFICATION_PAGE_SIZE = 30;
/** Upper bound for an explicit `limit`. */
export const NOTIFICATION_PAGE_MAX = 100;

export const NOTIFICATION_KINDS: readonly NotificationKind[] = ["broadcast", "reminder", "event-update", "arrival-reminder", "arrival-update", "arrival-member", "guest-change", "guest-signup", "party-update", "support-request", "support-update", "transport-request", "hunt-finished"];

/** Chip on the guest inbox (unchanged wording). */
export const GUEST_KIND_LABEL: Record<NotificationKind, string> = {
  broadcast: "From us",
  reminder: "Reminder",
  "event-update": "Schedule update",
  "arrival-reminder": "From us",
  "arrival-update": "Arrival update",
  "arrival-member": "Arrival update",
  "guest-change": "Guest list",
  "guest-signup": "Guest list",
  "party-update": "Your party",
  "support-request": "Help request",
  "support-update": "Help request",
  "transport-request": "Transport",
  "hunt-finished": "Treasure hunt",
};

/** Chip / kind filter in /admin. */
export const ADMIN_KIND_LABEL: Record<NotificationKind, string> = {
  broadcast: "Broadcast",
  reminder: "Reminder",
  "event-update": "Event update",
  "arrival-reminder": "Arrival reminder",
  "arrival-update": "Arrival update",
  "arrival-member": "Party arrival",
  "guest-change": "Guest list",
  "guest-signup": "New sign-up",
  "party-update": "Party update",
  "support-request": "Support request",
  "support-update": "Support update",
  "transport-request": "Transport request",
  "hunt-finished": "Treasure hunt finished",
};

export interface NotificationCursor {
  /** UTC ISO instant, up to microseconds ("2026-12-02T10:15:00.123456Z"). */
  sentAt: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

export const isUuid = (s: string): boolean => UUID.test(s);

function toBase64Url(s: string): string {
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(s)) return null;
  try {
    return atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4));
  } catch {
    return null;
  }
}

export function encodeCursor(c: NotificationCursor): string {
  return toBase64Url(`${c.sentAt}|${c.id.toLowerCase()}`);
}

/** The cursor, or null when it isn't one we issued (malformed, bad date, bad id). */
export function decodeCursor(raw: string | null | undefined): NotificationCursor | null {
  if (!raw || raw.length > 200) return null;
  const text = fromBase64Url(raw);
  if (!text) return null;
  const [sentAt, id, ...rest] = text.split("|");
  if (rest.length || !sentAt || !id) return null;
  if (!ISO_UTC.test(sentAt) || Number.isNaN(Date.parse(sentAt)) || !isUuid(id)) return null;
  return { sentAt, id: id.toLowerCase() };
}

export interface NotificationQuery {
  before: NotificationCursor | null;
  limit: number;
  kind: NotificationKind | null;
  guestId: string | null;
}

/**
 * Query string → filters. Guests may pass `before` and `limit`; admins also `kind` and `guestId` (`allowFilters`).
 * Empty values count as absent. Returns `issues` (field → message) for anything invalid.
 */
export function parseNotificationQuery(
  params: URLSearchParams,
  opts: { allowFilters?: boolean } = {},
): { ok: true; query: NotificationQuery } | { ok: false; issues: Record<string, string> } {
  const issues: Record<string, string> = {};
  const get = (k: string) => {
    const v = params.get(k);
    return v === null || v.trim() === "" ? null : v.trim();
  };

  const beforeRaw = get("before");
  const before = beforeRaw === null ? null : decodeCursor(beforeRaw);
  if (beforeRaw !== null && !before) issues.before = "Invalid cursor — pass the nextCursor of a previous page";

  const limitRaw = get("limit");
  let limit = NOTIFICATION_PAGE_SIZE;
  if (limitRaw !== null) {
    const n = Number(limitRaw);
    if (!Number.isInteger(n) || n < 1 || n > NOTIFICATION_PAGE_MAX) issues.limit = `limit must be a whole number from 1 to ${NOTIFICATION_PAGE_MAX}`;
    else limit = n;
  }

  let kind: NotificationKind | null = null;
  let guestId: string | null = null;
  if (opts.allowFilters) {
    const k = get("kind");
    if (k !== null) {
      if ((NOTIFICATION_KINDS as readonly string[]).includes(k)) kind = k as NotificationKind;
      else issues.kind = `Unknown kind “${k}”. Use one of: ${NOTIFICATION_KINDS.join(", ")}`;
    }
    const g = get("guestId");
    if (g !== null) {
      if (isUuid(g)) guestId = g.toLowerCase();
      else issues.guestId = "guestId must be a guest id (uuid)";
    }
  }

  return Object.keys(issues).length ? { ok: false, issues } : { ok: true, query: { before, limit, kind, guestId } };
}

/** Query string for the next page / a filter (empty values left out). */
export function notificationQueryString(q: { before?: string | null; kind?: string | null; guestId?: string | null }): string {
  const p = new URLSearchParams();
  if (q.guestId) p.set("guestId", q.guestId);
  if (q.kind) p.set("kind", q.kind);
  if (q.before) p.set("before", q.before);
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Newest first: `sentAt` desc, then id desc (the server's order). */
export function compareNotifications(a: Pick<BroadcastNotification, "sentAt" | "id">, b: Pick<BroadcastNotification, "sentAt" | "id">): number {
  const t = Date.parse(b.sentAt) - Date.parse(a.sentAt);
  if (t !== 0) return t;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Combine what is on screen with another page (an older page, or a refreshed first page): each notification once,
 * newest first. Items already shown stay, so a refresh never drops older pages the reader loaded.
 */
export function mergeNotifications<T extends Pick<BroadcastNotification, "sentAt" | "id">>(current: readonly T[], incoming: readonly T[]): T[] {
  const byId = new Map<string, T>();
  for (const n of current) byId.set(n.id, n);
  for (const n of incoming) byId.set(n.id, n); // the newer copy wins
  return [...byId.values()].sort(compareNotifications);
}

/** "Ana Ray, Ben Cole and 3 more" */
export function nameList(names: readonly string[], max = 4): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/**
 * Who a notification was addressed to, for the admin list:
 * - a recipient list (arrival reminder / arrival update): the guests' names;
 * - no audience (recorded before invitations existed): everyone;
 * - a broadcast: the invitations it was sent to (exact match; admins always get a copy);
 * - an event update / reminder: the event's invitations (whoever can see the event, incl. "Everything" holders).
 */
export function addressedTo(
  n: Pick<AdminNotification, "kind" | "audience" | "recipientGuestIds" | "recipientNames">,
  list: readonly Invitation[] = INVITATIONS,
): string {
  if (n.recipientGuestIds.length) return `To: ${nameList(n.recipientNames)}`;
  if (n.audience.length === 0) return "To: Everyone (before invitations)";
  const labels = n.audience.map((k) => invitationLabel(k, list)).join(", ");
  return n.kind === "broadcast" ? `To: ${labels}` : `To: guests invited to the event (${labels})`;
}
