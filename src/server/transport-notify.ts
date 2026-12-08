/**
 * "transport-request": admins and managers are told, separately from the general "guest-change" notice, whenever a
 * guest answers "Yes" to transport getting there and / or heading back, for themselves or someone in their party (on
 * /party, /profile, in the welcome questions or when adding a member). Only a change to Yes counts (not answering it
 * again, not No). One push + inbox entry per save, saying which way(s), addressed to every admin and manager except
 * whoever answered. Errors are logged, never thrown. Copy: content/ui.json `party.transportNotice*`.
 */
import { fill, getUi } from "@/lib/content";
import type { BroadcastNotification, GuestProfile, GuestUpsertResult } from "@/lib/types";
import { staffIds } from "./guest-change-notify";
import { recordNotification } from "./notifications";
import { sendToGuests } from "./push";

/** Where the notification links to: the Guests tab (its "Needs transport" column). */
export const TRANSPORT_REQUEST_URL = "/admin#guests";

const nameOf = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

/** Which ways a saved change newly says Yes to (from an upsert result's changes). */
export function transportYes(changes: GuestUpsertResult["changes"]): { there: boolean; back: boolean } {
  return { there: changes?.needsTransport?.to === true, back: changes?.needsReturnTransport?.to === true };
}

/** `actor` said `member` needs transport (`which` ways). Nothing when neither. */
export async function notifyTransportRequested(
  actor: Pick<GuestProfile, "id" | "firstName" | "lastName">,
  member: { id: string; firstName: string; lastName: string },
  partyName: string | null,
  which: { there: boolean; back: boolean },
): Promise<BroadcastNotification | null> {
  if (!which.there && !which.back) return null;
  try {
    const ui = await getUi();
    const recipients = (await staffIds()).filter((id) => id !== actor.id);
    // An empty recipient list would mean "everyone": never record one.
    if (recipients.length === 0) return null;
    const way = which.there && which.back ? ui.party.transportWayBoth : which.there ? ui.party.transportWayThere : ui.party.transportWayBack;
    const vars = { actor: nameOf(actor), name: nameOf(member), party: partyName?.trim() || nameOf(member), way };
    const title = fill(ui.party.transportNoticeTitle, vars);
    const body = fill(actor.id === member.id ? ui.party.transportNoticeSelf : ui.party.transportNoticeOther, vars);
    let reached = 0;
    try {
      reached = (await sendToGuests(recipients, { title, body, url: TRANSPORT_REQUEST_URL, tag: `transport-request-${member.id}` })).guests;
    } catch (err) {
      console.error("[transport-request] push failed:", (err as Error)?.message ?? err);
    }
    return await recordNotification({ title, body, url: TRANSPORT_REQUEST_URL, kind: "transport-request", recipientGuestIds: recipients, recipients: reached });
  } catch (err) {
    console.error("[transport-request] notification failed:", (err as Error)?.message ?? err);
    return null;
  }
}
