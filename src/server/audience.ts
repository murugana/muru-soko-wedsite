/**
 * Who sees what (server side). The rules live in src/lib/invitations.ts; this module applies them to events and
 * notifications. See docs/ARCHITECTURE.md → Invitations.
 */
import type { BroadcastNotification } from "@/lib/types";
import { canSeeEvent, inNotificationAudience } from "@/lib/invitations";

export interface AudienceGuest {
  role: string;
  invitations: readonly string[];
}

/** Event visibility: admins see everything; guests with `all`, or with an effective invitation in the audience. */
export function eventVisibleTo(audience: readonly string[], guest: AudienceGuest): boolean {
  return canSeeEvent(guest, audience);
}

/**
 * Whether a notification's audience includes the guest:
 * - admins: always (their inbox shows everything, except notifications addressed to other guests by id);
 * - empty audience: everyone (notifications recorded before invitations existed);
 * - event updates and reminders: whoever can see the event (its audience, event rule);
 * - admin broadcasts: exact match on the guest's own invitation keys (`none` = no invitation set).
 */
export function notificationAudienceMatches(
  n: { kind: BroadcastNotification["kind"]; audience: readonly string[] },
  guest: AudienceGuest,
): boolean {
  if (guest.role === "admin") return true;
  if (!n.audience || n.audience.length === 0) return true;
  if (n.kind === "event-update" || n.kind === "reminder") return canSeeEvent(guest, n.audience);
  return inNotificationAudience(guest.invitations, n.audience);
}
