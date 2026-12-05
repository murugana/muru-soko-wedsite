/**
 * Admin Guests tab helpers (pure, unit tested): parties as groups, the party-name picker hint, notification-device
 * summary and the list filters. Everything is derived from the cached admin guest list — no extra queries.
 */
import { arrivalLine, missingArrivalParties, normalizePartyName, partyKey } from "./arrival";
import { hasNoInvitation, invitationLabel, knownInvitations, NO_INVITATION, NO_INVITATION_NOTE } from "./invitations";
import { partyCountsLabel, partySizeOf } from "./party-counts";
import type { GuestRecord } from "./types";

/** An existing party for the picker: its spelling (the most common among members; ties → capitalised first) + size. */
export interface PartyOption {
  key: string;
  name: string;
  members: number;
}

export function partyOptions(guests: readonly Pick<GuestRecord, "id" | "partyName">[], excludeGuestId?: string): PartyOption[] {
  const byKey = new Map<string, { spellings: Map<string, number>; members: number }>();
  for (const g of guests) {
    if (g.id === excludeGuestId) continue;
    const name = normalizePartyName(g.partyName);
    if (!name) continue;
    const k = name.toLowerCase();
    let e = byKey.get(k);
    if (!e) byKey.set(k, (e = { spellings: new Map(), members: 0 }));
    e.members++;
    e.spellings.set(name, (e.spellings.get(name) ?? 0) + 1);
  }
  return [...byKey.entries()]
    .map(([key, e]) => {
      const name = [...e.spellings.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0];
      return { key, name, members: e.members };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type PartyHint =
  | { kind: "none" }
  /** Joins an existing party; `respelled` when the typed spelling differs (it's saved as `name`). */
  | { kind: "existing"; name: string; members: number; respelled: boolean }
  /** No other guest has this party name: a new party (or a typo). */
  | { kind: "new"; name: string };

/**
 * What the typed party name does: nothing (blank, or the guest's own unchanged party with nobody else in it), join an
 * existing party (ignoring case / extra spaces), or start a new one. `options` should exclude the guest being edited.
 */
export function partyHint(typed: string, options: readonly PartyOption[], currentPartyName?: string | null): PartyHint {
  const name = normalizePartyName(typed);
  if (!name) return { kind: "none" };
  const k = name.toLowerCase();
  const match = options.find((o) => o.key === k);
  if (match) return { kind: "existing", name: match.name, members: match.members, respelled: match.name !== name };
  if (partyKey(currentPartyName) === k) return { kind: "none" };
  return { kind: "new", name };
}

export type ArrivalStatus = "flight" | "self" | "missing";

export interface PartyGroup {
  /** "party:<key>" or "guest:<id>" (no party name → a party of one). */
  key: string;
  /** null = a guest without a party name. */
  partyName: string | null;
  members: GuestRecord[];
  /** Party size(s) entered on the members (distinct, sorted); normally one value. */
  declaredSizes: number[];
  /** Adults / kids entered on the members (distinct labels like "2 adults, 2 kids"); empty when no split is known. */
  declaredSplits: string[];
  /** A declared size differs from the number of members on the list (informative only). */
  sizeMismatch: boolean;
  arrival: { status: ArrivalStatus; text: string };
  /** Members with at least one device that has notifications on. */
  withDevices: number;
}

/**
 * Guests grouped by party (same party name ignoring case / extra spaces). Guests without a party name are their own
 * one-person party, as in the arrival rule. Sorted by party name (one-person parties by the guest's name).
 */
export function groupByParty(guests: readonly GuestRecord[], timeZone: string): PartyGroup[] {
  const groups = new Map<string, GuestRecord[]>();
  for (const g of guests) {
    const k = partyKey(g.partyName);
    const key = k ? `party:${k}` : `guest:${g.id}`;
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  const options = new Map(partyOptions(guests).map((o) => [o.key, o.name]));
  return [...groups.entries()]
    .map(([key, members]): PartyGroup => {
      const sorted = [...members].sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`));
      const k = partyKey(sorted[0].partyName);
      const declaredSizes = [...new Set(sorted.map((m) => partySizeOf(m)).filter((n): n is number => n != null))].sort((a, b) => a - b);
      // Arrival answers are per person: one line when every member has the same answer, else who is still missing.
      const lines = sorted.map((m) => arrivalLine(m, guests, timeZone));
      const missing = sorted.filter((_, i) => lines[i].status === "missing");
      const answers = new Set(sorted.map((m) => (m.arrival ? `${m.arrival.flightNumber}|${m.arrival.arrivalAt}` : m.arrivalSelfArranged ? "self" : "")));
      const status: ArrivalStatus = missing.length ? "missing" : lines[0].status;
      const text =
        answers.size === 1
          ? sorted.length > 1
            ? lines[0].text.replace(/ \((entered|set) by [^)]*\)$/, "")
            : lines[0].text
          : missing.length === sorted.length
            ? "Arrival: not entered yet"
            : missing.length
              ? `Arrival: ${sorted.length - missing.length} of ${sorted.length} entered — missing ${missing.map((m) => m.firstName).join(", ")}`
              : `Arrival: ${sorted.length} different answers`;
      return {
        key,
        partyName: k ? (options.get(k) ?? normalizePartyName(sorted[0].partyName)) : null,
        members: sorted,
        declaredSizes,
        declaredSplits: [...new Set(sorted.map((m) => partyCountsLabel(m.partyAdults, m.partyKids)).filter((s): s is string => !!s))],
        sizeMismatch: declaredSizes.some((n) => n !== sorted.length),
        arrival: { status, text },
        withDevices: sorted.filter((m) => m.pushSubscriptions > 0).length,
      };
    })
    .sort((a, b) => groupLabel(a).localeCompare(groupLabel(b)));
}

export const groupLabel = (g: Pick<PartyGroup, "partyName" | "members">) =>
  (g.partyName ?? `${g.members[0].firstName} ${g.members[0].lastName}`).toLowerCase();

/** "N of M guests have notifications on" (≥1 push subscription). Every guest counts, test accounts included. */
export function deviceSummary(guests: readonly Pick<GuestRecord, "pushSubscriptions">[]): { withDevices: number; total: number } {
  return { withDevices: guests.filter((g) => g.pushSubscriptions > 0).length, total: guests.length };
}

/** Ids of guests whose party has no arrival answer yet (same rule as the reminder's recipients). */
export function missingArrivalIds(guests: readonly GuestRecord[]): Set<string> {
  return new Set(missingArrivalParties(guests).flatMap((p) => p.guests.map((g) => g.id)));
}

export interface GuestFilters {
  query: string;
  onlyMissingArrival: boolean;
  onlyNoDevices: boolean;
  /** Only guests holding this invitation key ("none" = no invitation set); "" / omitted = any. */
  invitation?: string;
}

/** Whether a guest holds `invitation` exactly ("none" = no invitation set → reception only). */
export function hasInvitation(g: Pick<GuestRecord, "invitations">, invitation: string): boolean {
  return invitation === NO_INVITATION ? hasNoInvitation(g.invitations) : knownInvitations(g.invitations).includes(invitation);
}

/** Text a guest is found by in the search box: name, phone, invitations (keys + labels), hotel, party and the arrival line. */
export function guestSearchText(g: GuestRecord, all: readonly GuestRecord[], timeZone: string): string {
  return [
    g.firstName,
    g.lastName,
    g.phone ?? "no login",
    hasNoInvitation(g.invitations) ? NO_INVITATION_NOTE : g.invitations.map((k) => `${k} ${invitationLabel(k)}`).join(" "),
    g.accommodation.hotelName ?? "",
    g.partyName ?? "",
    arrivalLine(g, all, timeZone).text,
  ]
    .join(" ")
    .toLowerCase();
}

/** The guests shown with the search box + filters (filters combine with AND). */
export function filterGuests(all: readonly GuestRecord[], f: GuestFilters, timeZone: string): GuestRecord[] {
  const q = f.query.trim().toLowerCase();
  const missing = f.onlyMissingArrival ? missingArrivalIds(all) : null;
  return all.filter(
    (g) =>
      (!missing || missing.has(g.id)) &&
      (!f.onlyNoDevices || g.pushSubscriptions === 0) &&
      (!f.invitation || hasInvitation(g, f.invitation)) &&
      (!q || guestSearchText(g, all, timeZone).includes(q)),
  );
}

/**
 * Party groups shown in the "By party" view: a party is shown when any member passes the filters (all of its members
 * are listed, so the party stays readable). Party-level facts (arrival, devices) are computed on the whole party.
 */
export function filterGroups(all: readonly GuestRecord[], f: GuestFilters, timeZone: string): PartyGroup[] {
  const shown = new Set(filterGuests(all, f, timeZone).map((g) => g.id));
  return groupByParty(all, timeZone).filter((grp) => grp.members.some((m) => shown.has(m.id)));
}
