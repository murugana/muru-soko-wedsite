/**
 * "arrival-update": when a guest saves their own arrival answer on /travel or the home banner (PUT /api/me/arrival)
 * — a first flight, a changed flight, "we'll make our own way", or clearing it (incl. undoing "own way") — every
 * admin gets a push and an inbox entry addressed only to them (`recipient_guest_ids` = the admins at send time), so
 * other guests never see it. A save that changes nothing notifies nobody. Admin edits through the guest upsert
 * procedure don't call this. Self-contained on purpose (only uses recordNotification + sendToGuests).
 */
import { partySizeOf } from "@/lib/party-counts";
import { eq } from "drizzle-orm";
import { arrivalNotice, arrivalStateOf } from "@/lib/arrival-summary";
import { getSite, getUi } from "@/lib/content";
import type { ArrivalResponse, BroadcastNotification } from "@/lib/types";
import { getDb } from "./db";
import { guests } from "./db/schema";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";

/** Where the admins' notification links to: the Guests tab (arrival per guest / party). */
export const ARRIVAL_UPDATE_URL = "/admin#guests";

/**
 * Notify every admin about a guest's arrival change (`before` → `after`, as returned by GET/PUT /api/me/arrival).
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
  const adminIds = (await db.select({ id: guests.id }).from(guests).where(eq(guests.role, "admin"))).map((r) => r.id);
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
