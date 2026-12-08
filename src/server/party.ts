/**
 * /party ("Your party"): the logged-in guest and everyone in their party, with their profile answers — where they're
 * staying, which events they're coming to, whether they need transport — which anyone in the party can change, and
 * adding / correcting / removing members who can't log in. Every write goes through the guest upsert procedure
 * (./guest-upsert.ts) with the guest as the actor, so its checks apply and admins + managers are told
 * ("guest-change"). Each other member whose details changed is told who did it ("party-update", ./party-notify.ts).
 * Answering "We need transport: Yes" also sends admins + managers a separate "transport-request" (./transport-notify.ts).
 */
import { eq, sql } from "drizzle-orm";
import { partyKey } from "@/lib/arrival";
import { fill, getSite, getUi } from "@/lib/content";
import type { GuestAnswers, GuestProfile, PartyMemberView, PartyView, StayChoice } from "@/lib/types";
import { getDb } from "./db";
import { guests, type GuestRow } from "./db/schema";
import { listEventsForGuestDb } from "./events";
import { deleteGuest } from "./guests";
import { upsertGuests } from "./guest-upsert";
import { listHotelsDb } from "./hotels";
import { HttpError } from "./http";
import { notifyMemberAdded, notifyMemberUpdated } from "./party-notify";
import { notifyTransportRequested, transportYes } from "./transport-notify";
import { toDeparture } from "./mappers";
import type { DepartureBody, PartyMemberAdd, PartyMemberPatch, ProfileAnswerKey, ProfileAnswers } from "./validation";

const loose = (s: string | null | undefined) => (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const fullName = (g: { firstName: string; lastName: string }) => `${g.firstName} ${g.lastName}`.trim();

/** The guest's row and the rest of their party (same rule as partyKey(); a guest without a party name is alone). */
async function loadPartyRows(guestId: string): Promise<{ self: GuestRow; party: GuestRow[] } | null> {
  const db = await getDb();
  const [self] = await db.select().from(guests).where(eq(guests.id, guestId)).limit(1);
  if (!self) return null;
  const key = partyKey(self.partyName);
  const others = key
    ? await db.select().from(guests).where(sql`lower(regexp_replace(btrim(${guests.partyName}), '\\s+', ' ', 'g')) = ${key} and ${guests.id} <> ${guestId}`)
    : [];
  return { self, party: [self, ...others] };
}

async function resortNames(): Promise<string[]> {
  const site = await getSite();
  return [site.venue.name, site.venue.shortName];
}

function stayOf(g: GuestRow, resort: readonly string[]): { stay: StayChoice; hotelName: string | null } {
  const isResort = (n: string | null) => !!n && resort.map(loose).includes(loose(n));
  if (g.stayingOnProperty || isResort(g.hotelName)) return { stay: "resort", hotelName: null };
  if (g.hotelName) return { stay: "hotel", hotelName: g.hotelName };
  if (g.noHotel) return { stay: "none", hotelName: null };
  return { stay: null, hotelName: null };
}

/** The guest's party as /party shows it; null = no such guest. */
export async function getPartyView(guestId: string): Promise<PartyView | null> {
  const loaded = await loadPartyRows(guestId);
  if (!loaded) return null;
  const site = await getSite();
  const resort = await resortNames();
  const hotels = (await listHotelsDb()).map((h) => h.name).filter((n) => !resort.map(loose).includes(loose(n)));
  const byName = (a: GuestRow, b: GuestRow) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`) || a.id.localeCompare(b.id);
  const ordered = [loaded.self, ...loaded.party.slice(1).sort(byName)];
  const members: PartyMemberView[] = await Promise.all(
    ordered.map(async (g) => {
      const events = (await listEventsForGuestDb({ role: g.role, invitations: g.invitations ?? [] })).map((e) => ({ id: e.id, title: e.title, startsAt: e.startsAt }));
      const visible = new Set(events.map((e) => e.id));
      return {
        guestId: g.id,
        firstName: g.firstName,
        lastName: g.lastName,
        kid: g.kid,
        you: g.id === guestId,
        canLogin: !!g.phone,
        ...stayOf(g, resort),
        attending: g.attendingEventIds == null ? null : g.attendingEventIds.filter((id) => visible.has(id)),
        needsTransport: g.needsTransport ?? null,
        needsReturnTransport: g.needsReturnTransport ?? null,
        departure: toDeparture(g),
        events,
        editable: g.id !== guestId && !g.phone,
      };
    }),
  );
  const partyName = loaded.self.partyName?.trim() || null;
  return { partyName, members, resortName: site.venue.shortName, hotels };
}

/**
 * Every profile-answer column (GuestAnswers) and the /api/me/party parameter that sets it. A new column breaks the
 * build here until it has a parameter, and the parameter breaks it in src/components/profile-questions.tsx until it
 * has a question — so a new guest field always shows up on /party, in the welcome questions and in the add form.
 */
export const ANSWER_PATCH_KEYS: Record<keyof GuestAnswers, ProfileAnswerKey> = {
  noHotel: "stay",
  needsTransport: "needsTransport",
  needsReturnTransport: "needsReturnTransport",
  attendingEventIds: "attending",
};

/** Answer parameters → upsert parameters (checks the hotel is on the list and the events are theirs). */
async function answersToUpsert(body: ProfileAnswers, who: { role: GuestRow["role"]; invitations: string[] }): Promise<Record<string, unknown>> {
  const item: Record<string, unknown> = {};
  if (body.stay !== undefined) {
    if (body.stay === null) Object.assign(item, { hotelName: null, stayingOnProperty: false, noHotel: false });
    else if (body.stay === "none") Object.assign(item, { noHotel: true });
    else if (body.stay === "resort") Object.assign(item, { stayingOnProperty: true, hotelName: (await getSite()).venue.name });
    else {
      const resort = await resortNames();
      const hotel = (await listHotelsDb()).find((h) => loose(h.name) === loose(body.hotelName));
      if (!hotel) throw new HttpError(400, "Pick one of the hotels on the list", { hotelName: "Pick one of the hotels on the list" });
      Object.assign(item, { stayingOnProperty: resort.map(loose).includes(loose(hotel.name)), hotelName: hotel.name });
    }
  }
  if (body.attending !== undefined) {
    if (body.attending !== null) {
      const visible = new Set((await listEventsForGuestDb(who)).map((e) => e.id));
      if (body.attending.some((id) => !visible.has(id.toLowerCase()))) throw new HttpError(400, "That event isn't one they're invited to", { attending: "Pick from their events" });
    }
    item.attending = body.attending === null ? null : body.attending.map((id) => id.toLowerCase());
  }
  if (body.needsTransport !== undefined) item.needsTransport = body.needsTransport;
  if (body.needsReturnTransport !== undefined) item.needsReturnTransport = body.needsReturnTransport;
  return item;
}

/** The first problem a failed upsert reported, as a 400 (or 409 for a duplicate). */
function upsertError(errors: Record<string, string> | undefined, conflict: boolean): never {
  const message = Object.values(errors ?? {})[0] ?? "Invalid input";
  throw new HttpError(conflict ? 409 : 400, message, errors);
}

/** Change a party member's answers (or, for a member who can't log in, their name / kid). */
export async function updatePartyMember(actor: GuestProfile, memberId: string, body: PartyMemberPatch): Promise<PartyView> {
  const loaded = await loadPartyRows(actor.id);
  if (!loaded) throw new HttpError(401, "Please log in");
  const member = loaded.party.find((m) => m.id === memberId);
  if (!member) throw new HttpError(404, "That person isn't in your party");
  const editable = member.id !== actor.id && !member.phone;
  if (!editable && (body.firstName !== undefined || body.lastName !== undefined || body.kid !== undefined))
    throw new HttpError(403, "Only the names of people who can't log in can be changed here — ask us on the Help page");

  const item: Record<string, unknown> = { id: member.id, ...(await answersToUpsert(body, { role: member.role, invitations: member.invitations ?? [] })) };
  if (body.firstName !== undefined) item.firstName = body.firstName;
  if (body.lastName !== undefined) item.lastName = body.lastName;
  if (body.kid !== undefined) item.kid = body.kid;

  const { response } = await upsertGuests([item], { actorId: actor.id });
  const r = response.results[0];
  if (r.action === "error") upsertError(r.errors, false);
  if (r.action === "update" && member.id !== actor.id) await notifyMemberUpdated(actor, member.id, Object.keys(r.changes ?? {}));
  // "Yes, we need transport" (either way) → admins + managers get their own notice.
  if (r.action === "update") await notifyTransportRequested(actor, member, member.partyName, transportYes(r.changes));
  return (await getPartyView(actor.id))!;
}

/**
 * Leaving time / return flight for the guest and (applyTo) others in their party, through the upsert with the guest as
 * the actor (so admins + managers get the "guest-change" notice). Each other member whose details changed is told.
 */
export async function setDeparture(actor: GuestProfile, body: DepartureBody): Promise<PartyView> {
  const loaded = await loadPartyRows(actor.id);
  if (!loaded) throw new HttpError(401, "Please log in");
  const ids = body.applyTo?.map((id) => id.toLowerCase()) ?? [actor.id];
  const inParty = new Set(loaded.party.map((m) => m.id));
  if (ids.some((id) => !inParty.has(id))) throw new HttpError(404, "That person isn't in your party");
  const set: Record<string, unknown> = {};
  for (const k of ["leaveAt", "departureFlight", "departureAt"] as const) if (body[k] !== undefined) set[k] = body[k];
  if (Object.keys(set).length === 0) return (await getPartyView(actor.id))!;
  const { response } = await upsertGuests(ids.map((id) => ({ id, ...set })), { actorId: actor.id });
  const failed = response.results.find((r) => r.action === "error");
  if (failed) upsertError(failed.errors, false);
  for (const r of response.results) {
    if (r.action === "update" && r.guestId && r.guestId !== actor.id) await notifyMemberUpdated(actor, r.guestId, Object.keys(r.changes ?? {}));
  }
  return (await getPartyView(actor.id))!;
}

/** Add someone to the guest's party (a guest without a party name gets one: "The {lastName} family"). */
export async function addPartyMember(actor: GuestProfile, body: PartyMemberAdd): Promise<{ party: PartyView; addedId: string }> {
  const loaded = await loadPartyRows(actor.id);
  if (!loaded) throw new HttpError(401, "Please log in");
  const ui = await getUi();
  const partyName = loaded.self.partyName?.trim() || fill(ui.party.newPartyName, { lastName: loaded.self.lastName });
  const name = fullName(body);
  const { response } = await upsertGuests(
    // Same invitations as the person adding them (so they can choose from the same events); their answers are what the
    // add form sent — copied from the adder ("Same as …", ticked) or set there.
    [
      {
        firstName: body.firstName,
        lastName: body.lastName,
        phone: body.phone,
        kid: body.kid ?? false,
        partyName,
        invitations: loaded.self.invitations ?? [],
        ...(await answersToUpsert(body, { role: "guest", invitations: loaded.self.invitations ?? [] })),
      },
    ],
    { actorId: actor.id, createOnly: true },
  );
  const r = response.results[0];
  if (r.action === "error") {
    const duplicate = Object.values(r.errors ?? {}).some((m) => /already exists|same last name/i.test(m));
    if (duplicate) throw new HttpError(409, fill(ui.party.addConflict, { name }));
    upsertError(r.errors, false);
  }
  const addedId = r.guestId!;
  // Someone who joined with a sign-up code brings the people they add under the same code (Admin → Sign-up codes).
  if (loaded.self.signupCodeId) await (await getDb()).update(guests).set({ signupCodeId: loaded.self.signupCodeId }).where(eq(guests.id, addedId));
  if (!loaded.self.partyName?.trim()) {
    const saved = await upsertGuests([{ id: actor.id, partyName }], { actorId: actor.id });
    if (saved.response.results[0].action === "error") upsertError(saved.response.results[0].errors, false);
  }
  await notifyMemberAdded(actor, addedId, partyName);
  await notifyTransportRequested(actor, { id: addedId, firstName: body.firstName, lastName: body.lastName }, partyName, {
    there: body.needsTransport === true,
    back: body.needsReturnTransport === true,
  });
  return { party: (await getPartyView(actor.id))!, addedId };
}

/** Remove a member who can't log in from the guest list (only from /party by someone in their party). */
export async function removePartyMember(actor: GuestProfile, memberId: string): Promise<PartyView> {
  const loaded = await loadPartyRows(actor.id);
  if (!loaded) throw new HttpError(401, "Please log in");
  const member = loaded.party.find((m) => m.id === memberId);
  if (!member) throw new HttpError(404, "That person isn't in your party");
  if (member.id === actor.id || member.phone) throw new HttpError(403, "Only people who can't log in can be removed here — ask us on the Help page");
  await deleteGuest(member.id, actor.id);
  return (await getPartyView(actor.id))!;
}
