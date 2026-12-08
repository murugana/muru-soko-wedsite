/**
 * "party-update": a party member is told when someone else in their party changed their details on /party (where
 * they're staying, events, transport, name) or added them to the party — push + an inbox entry addressed only to them.
 * A member with no device yet (or no login) still gets the inbox entry, pushed with their backlog when they turn
 * notifications on for the first time (./push.ts). Field names only, never values. Errors are logged, never thrown.
 * Copy: content/ui.json `party.notice*`, field names `guestChanges.fields`.
 */
import { fill, getUi } from "@/lib/content";
import type { BroadcastNotification, GuestProfile, GuestUpsertField } from "@/lib/types";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";

/** Where the notification links to. */
export const PARTY_URL = "/profile";

const nameOf = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

async function send(memberId: string, title: string, body: string): Promise<BroadcastNotification | null> {
  try {
    let reached = 0;
    try {
      reached = (await sendToGuests([memberId], { title, body, url: PARTY_URL, tag: `party-update-${memberId}` })).guests;
    } catch (err) {
      console.error("[party-update] push failed:", (err as Error)?.message ?? err);
    }
    return await recordNotification({ title, body, url: PARTY_URL, kind: "party-update", recipientGuestIds: [memberId], recipients: reached });
  } catch (err) {
    console.error("[party-update] notification failed:", (err as Error)?.message ?? err);
    return null;
  }
}

/** `actor` changed these fields of `memberId` (upsert field names). Nothing when no field changed. */
export async function notifyMemberUpdated(actor: Pick<GuestProfile, "firstName" | "lastName">, memberId: string, fields: readonly string[]) {
  if (!fields.length) return null;
  const ui = await getUi();
  const labels = [...new Set(fields.map((f) => ui.guestChanges.fields[f as GuestUpsertField] ?? f))];
  return send(memberId, ui.party.noticeTitle, fill(ui.party.noticeUpdated, { name: nameOf(actor), fields: labels.join(", ") }));
}

/** `actor` added `memberId` to `partyName`. */
export async function notifyMemberAdded(actor: Pick<GuestProfile, "firstName" | "lastName">, memberId: string, partyName: string) {
  const ui = await getUi();
  return send(memberId, ui.party.noticeTitle, fill(ui.party.noticeAdded, { name: nameOf(actor), party: partyName }));
}
