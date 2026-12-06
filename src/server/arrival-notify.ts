/**
 * Arrival notifications (both self-contained: they only use recordNotification + sendToGuests).
 *
 * "arrival-update": when a guest saves their own arrival answer on /travel or the home banner (PUT /api/me/arrival)
 * — a first flight, a changed flight, "we'll make our own way", or clearing it (incl. undoing "own way") — every
 * admin and manager gets a push and an inbox entry addressed only to them (`recipient_guest_ids` = admins + managers at send time), so
 * other guests never see it. A save that changes nothing notifies nobody. Admin edits through the guest upsert
 * procedure don't call this.
 *
 * "arrival-member": the party members whose answer someone else in the party gave or changed (see below).
 */
import { partySizeOf } from "@/lib/party-counts";
import { eq, inArray } from "drizzle-orm";
import { arrivalNotice, arrivalStateOf, memberArrivalNotice } from "@/lib/arrival-summary";
import { getSite, getUi } from "@/lib/content";
import type { ArrivalResponse, BroadcastNotification } from "@/lib/types";
import { getDb } from "./db";
import { guests } from "./db/schema";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";
import { staffIds } from "./guest-change-notify";

/** Where the admins' notification links to: the Guests tab (arrival per guest / party). */
export const ARRIVAL_UPDATE_URL = "/admin#guests";

/**
 * Notify every admin and manager about a guest's arrival change (`before` → `after`, as returned by GET/PUT /api/me/arrival).
 * Returns the inbox entry, or null when nothing changed / there are no admins. A failing push is logged and never
 * thrown (the inbox entry is still recorded); callers should still catch, so the guest's save never fails.
 */
export async function notifyAdminsOfArrivalChange(
  guestId: string,
  before: Pick<ArrivalResponse, "arrival" | "selfArranged">,
  after: Pick<ArrivalResponse, "arrival" | "selfArranged">,
): Promise<BroadcastNotification | null> {
  const [site, ui] = await Promise.all([getSite(), getUi()]);
  const db = await getDb();
  const [row] = await db
    .select({ firstName: guests.firstName, lastName: guests.lastName, partyName: guests.partyName, adults: guests.partyAdults, kids: guests.partyKids })
    .from(guests)
    .where(eq(guests.id, guestId))
    .limit(1);
  if (!row) return null;
  const guest = { ...row, partySize: partySizeOf({ partyAdults: row.adults, partyKids: row.kids }) };
  const notice = arrivalNotice({ guest, before: arrivalStateOf(before), after: arrivalStateOf(after), timeZone: site.timezone, copy: ui.arrival });
  if (!notice) return null;
  // Admins and managers (managers see the Guests tab read-only).
  const adminIds = await staffIds();
  // An empty recipient list would mean "everyone" — never record one without admins.
  if (adminIds.length === 0) return null;
  let reached = 0;
  try {
    const result = await sendToGuests(adminIds, { ...notice, url: ARRIVAL_UPDATE_URL, tag: `arrival-update-${guestId}` });
    reached = result.guests;
  } catch (err) {
    console.error("[arrival-update] push to admins failed:", (err as Error)?.message ?? err);
  }
  return recordNotification({ ...notice, url: ARRIVAL_UPDATE_URL, kind: "arrival-update", recipientGuestIds: adminIds, recipients: reached });
}

/** Where a party member's notification links to: their arrival card on Getting There. */
export const ARRIVAL_MEMBER_URL = "/travel#arrival";

type ArrivalSide = Pick<ArrivalResponse, "arrival" | "selfArranged">;

/**
 * "arrival-member": tell each party member whose answer someone else (`actorId`) gave or changed, by push and an
 * inbox entry addressed only to them. A member with no device yet gets it from their inbox, and pushed with the
 * backlog when they turn notifications on for the first time (src/server/push.ts). The actor is never told about
 * their own change; unchanged answers notify nobody. A failing push is logged; the entry is still recorded.
 */
export async function notifyMembersOfArrivalChange(
  actorId: string,
  changes: readonly { guestId: string; before: ArrivalSide; after: ArrivalSide }[],
): Promise<BroadcastNotification[]> {
  const others = changes.filter((c) => c.guestId !== actorId);
  if (others.length === 0) return [];
  const [site, ui] = await Promise.all([getSite(), getUi()]);
  const db = await getDb();
  const [actor] = await db.select({ firstName: guests.firstName, lastName: guests.lastName }).from(guests).where(eq(guests.id, actorId)).limit(1);
  if (!actor) return [];
  const actorName = `${actor.firstName} ${actor.lastName}`.trim();
  const known = new Set(
    (await db.select({ id: guests.id }).from(guests).where(inArray(guests.id, others.map((c) => c.guestId)))).map((r) => r.id),
  );
  const sent: BroadcastNotification[] = [];
  for (const c of others) {
    if (!known.has(c.guestId)) continue;
    const notice = memberArrivalNotice({ actorName, before: arrivalStateOf(c.before), after: arrivalStateOf(c.after), timeZone: site.timezone, copy: ui.arrival });
    if (!notice) continue;
    let reached = 0;
    try {
      reached = (await sendToGuests([c.guestId], { ...notice, url: ARRIVAL_MEMBER_URL, tag: `arrival-member-${c.guestId}` })).guests;
    } catch (err) {
      console.error("[arrival-member] push failed:", (err as Error)?.message ?? err);
    }
    sent.push(await recordNotification({ ...notice, url: ARRIVAL_MEMBER_URL, kind: "arrival-member", recipientGuestIds: [c.guestId], recipients: reached }));
  }
  return sent;
}
