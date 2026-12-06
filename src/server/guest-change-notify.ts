/**
 * "guest-change": admins and managers are told whenever guests are added, changed or removed — one push + inbox entry
 * per save (a bulk upsert of 30 guests is one notification), addressed to every admin and manager at send time except
 * the person who saved. Text: guestChangeNotice (src/lib/guest-change-notice.ts), copy content/ui.json `guestChanges`.
 * Names and changed fields only, never values. Dry runs and failed saves notify nobody. Errors are logged, never thrown,
 * so a save never fails because of this. Guests' own arrival answers are announced separately ("arrival-update").
 */
import { inArray, or, eq } from "drizzle-orm";
import { guestChangeNotice, type GuestChanges } from "@/lib/guest-change-notice";
import { getUi } from "@/lib/content";
import type { BroadcastNotification, GuestUpsertField, GuestUpsertResponse } from "@/lib/types";
import { getDb } from "./db";
import { guests } from "./db/schema";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";

/** Where the notification links to: the Guests tab (managers see it read-only, without phone numbers). */
export const GUEST_CHANGE_URL = "/admin#guests";

/** Every admin and manager now. */
export async function staffIds(): Promise<string[]> {
  const db = await getDb();
  return (await db.select({ id: guests.id }).from(guests).where(or(eq(guests.role, "admin"), eq(guests.role, "manager")))).map((r) => r.id);
}

const fullName = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

/** What a saved upsert changed: new guests, and changed guests with their fields (incl. party members it also changed). */
export async function changesOfUpsert(response: GuestUpsertResponse): Promise<GuestChanges> {
  const added: string[] = [];
  const fieldsById = new Map<string, Set<GuestUpsertField>>();
  const touch = (id: string, fields: readonly GuestUpsertField[]) => {
    const set = fieldsById.get(id) ?? new Set<GuestUpsertField>();
    for (const f of fields) set.add(f);
    fieldsById.set(id, set);
  };
  const createdIds = new Set<string>();
  for (const r of response.results) {
    if (r.action === "create") {
      const first = String(r.changes?.firstName?.to ?? "");
      const last = String(r.changes?.lastName?.to ?? r.login?.lastName ?? "");
      added.push(`${first} ${last}`.trim());
      if (r.guestId) createdIds.add(r.guestId);
    } else if (r.action === "update" && r.guestId) {
      touch(r.guestId, Object.keys(r.changes ?? {}) as GuestUpsertField[]);
    }
    for (const a of r.alsoUpdates ?? []) touch(a.guestId, a.fields);
  }
  for (const id of createdIds) fieldsById.delete(id);
  const ids = [...fieldsById.keys()];
  const db = await getDb();
  const rows = ids.length ? await db.select({ id: guests.id, firstName: guests.firstName, lastName: guests.lastName }).from(guests).where(inArray(guests.id, ids)) : [];
  const nameOf = new Map(rows.map((r) => [r.id, fullName(r)]));
  const updated = ids.filter((id) => nameOf.has(id)).map((id) => ({ name: nameOf.get(id)!, fields: [...fieldsById.get(id)!] }));
  return { added, updated, removed: [] };
}

/** Send the notification for `changes` made by `actorId` (null = unknown). Returns the inbox entry, or null. */
export async function notifyStaffOfGuestChanges(actorId: string | null | undefined, changes: GuestChanges): Promise<BroadcastNotification | null> {
  try {
    const db = await getDb();
    const ui = await getUi();
    const [actor] = actorId ? await db.select({ firstName: guests.firstName, lastName: guests.lastName }).from(guests).where(eq(guests.id, actorId)).limit(1) : [];
    const notice = guestChangeNotice(actor ? fullName(actor) : null, changes, ui.guestChanges);
    if (!notice) return null;
    const recipients = (await staffIds()).filter((id) => id !== actorId);
    // An empty recipient list would mean "everyone" — never record one.
    if (recipients.length === 0) return null;
    let reached = 0;
    try {
      reached = (await sendToGuests(recipients, { ...notice, url: GUEST_CHANGE_URL, tag: `guest-change-${Date.now()}` })).guests;
    } catch (err) {
      console.error("[guest-change] push failed:", (err as Error)?.message ?? err);
    }
    return await recordNotification({ ...notice, url: GUEST_CHANGE_URL, kind: "guest-change", recipientGuestIds: recipients, recipients: reached });
  } catch (err) {
    console.error("[guest-change] notification failed:", (err as Error)?.message ?? err);
    return null;
  }
}
