/**
 * Invitations (pure; safe in the browser, on the server and in scripts).
 *
 * The couple's invitation list lives in content/invitations.json (ordered `{ key, label, description }`). A guest holds
 * zero or more invitation keys (`guests.tags` column, `invitations` in the API); an event lists the invitation keys
 * whose holders see it (`events.audience`).
 *
 * Rules (docs/ARCHITECTURE.md → Invitations):
 * - A guest's **effective** invitations are their keys that are on the list; a guest with none is invited to the
 *   reception only (`["reception"]`). Keys no longer on the list (old free-form tags) are ignored.
 * - **Events**: a guest sees an event iff their effective invitations share a key with the event's audience. Admins see
 *   everything; events for the reserved `admin-test` audience (Admin → Test) are seen by admins only.
 * - **Notifications** sent from Admin → Notify go to an explicit selection of invitation keys, matched exactly on the
 *   guest's own keys (no reception default); `none` selects guests with no invitation set.
 * - The old `all` ("Everything") invitation is retired: anywhere a list of keys is read, a leftover `all` stands for
 *   every invitation on the list (migration 0014 rewrote the guests who held it).
 */
import invitationsJson from "../../content/invitations.json";

export interface Invitation {
  /** Stable key stored on guests and events (lower-case letters, digits and dashes). */
  key: string;
  /** What the admin sees ("Wedding + reception"). */
  label: string;
  description: string;
  /** Events for this invitation widen the guest's own date line (header / home page) — the Dec 8 Mehendi. */
  extendsDates?: boolean;
}

/** Retired "Everything" key: read as every invitation on the list wherever it still turns up (old data, scripts). */
export const LEGACY_ALL_INVITATION = "all";
/** What a guest with no invitation set is invited to. */
export const DEFAULT_INVITATION = "reception";
/** Notification audience key for "guests with no invitation set" (never a real invitation key). */
export const NO_INVITATION = "none";
export const NO_INVITATION_LABEL = "No invitation set";
/** How the admin UI describes a guest with no invitation. */
export const NO_INVITATION_NOTE = "No invitation set → reception only";
/** Audience of the admin "Test" tab's events: not an invitation, so only admins (who see everything) see them. */
export const ADMIN_TEST_AUDIENCE = "admin-test";

const KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Validates the invitation list (content/invitations.json). Throws with a clear message when it is unusable. */
export function parseInvitations(raw: unknown): Invitation[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error("content/invitations.json must be a non-empty list");
  const seen = new Set<string>();
  const list = raw.map((entry, i) => {
    const e = entry as Partial<Invitation> | null;
    if (!e || typeof e.key !== "string" || !KEY_RE.test(e.key))
      throw new Error(`content/invitations.json entry ${i + 1}: "key" must be lower-case letters, digits and dashes`);
    if (e.key === NO_INVITATION || e.key === ADMIN_TEST_AUDIENCE || e.key === LEGACY_ALL_INVITATION) throw new Error(`content/invitations.json: "${e.key}" is reserved`);
    if (seen.has(e.key)) throw new Error(`content/invitations.json: "${e.key}" appears twice`);
    seen.add(e.key);
    if (typeof e.label !== "string" || !e.label.trim()) throw new Error(`content/invitations.json "${e.key}": "label" is required`);
    return {
      key: e.key,
      label: e.label.trim(),
      description: typeof e.description === "string" ? e.description : "",
      ...(e.extendsDates ? { extendsDates: true } : {}),
    };
  });
  if (!seen.has(DEFAULT_INVITATION)) throw new Error(`content/invitations.json must include "${DEFAULT_INVITATION}"`);
  return list;
}

/** The invitation list, in the couple's order. */
export const INVITATIONS: readonly Invitation[] = parseInvitations(invitationsJson);
export const INVITATION_KEYS: readonly string[] = INVITATIONS.map((i) => i.key);
/** What an event can be for: every invitation. */
export const EVENT_INVITATION_KEYS: readonly string[] = INVITATION_KEYS;

/** Trim, lower-case and de-duplicate (order kept); a leftover `all` becomes every invitation on the list. */
export function normalizeInvitations(keys: readonly string[] | null | undefined): string[] {
  const clean = (keys ?? []).map((k) => String(k).trim().toLowerCase()).filter(Boolean);
  return [...new Set(clean.flatMap((k) => (k === LEGACY_ALL_INVITATION ? INVITATION_KEYS : [k])))];
}

/** The keys that are on the invitation list, in list order. */
export function knownInvitations(raw: readonly string[] | null | undefined, keys: readonly string[] = INVITATION_KEYS): string[] {
  const have = new Set(normalizeInvitations(raw));
  return keys.filter((k) => have.has(k));
}

/** Keys that are not on the invitation list (e.g. old free-form tags), in the given order. */
export function unknownInvitations(raw: readonly string[] | null | undefined, keys: readonly string[] = INVITATION_KEYS): string[] {
  const known = new Set(keys);
  return normalizeInvitations(raw).filter((k) => !known.has(k));
}

/** True when the guest holds no (valid) invitation — they are invited to the reception only. */
export function hasNoInvitation(raw: readonly string[] | null | undefined): boolean {
  return knownInvitations(raw).length === 0;
}

/** The guest's invitations as the rules use them: their valid keys, or `["reception"]` when they have none. */
export function effectiveInvitations(raw: readonly string[] | null | undefined): string[] {
  const known = knownInvitations(raw);
  return known.length ? known : [DEFAULT_INVITATION];
}

/** Whether a guest sees an event: admins always; otherwise an effective invitation in the event's audience. */
export function canSeeEvent(
  guest: { role: string; invitations: readonly string[] },
  audience: readonly string[] | null | undefined,
): boolean {
  if (guest.role === "admin") return true;
  // The admin Test tab's events are for admins only — not even guests holding every invitation see them.
  if (normalizeInvitations(audience).includes(ADMIN_TEST_AUDIENCE)) return false;
  const mine = effectiveInvitations(guest.invitations);
  const wanted = new Set(normalizeInvitations(audience));
  return mine.some((k) => wanted.has(k));
}

/**
 * Whether a guest is in a notification's audience (Admin → Notify): exact match on the guest's own valid keys;
 * `none` in the audience selects guests with no invitation set. No implicit reception.
 */
export function inNotificationAudience(raw: readonly string[] | null | undefined, audience: readonly string[]): boolean {
  const chosen = new Set(normalizeInvitations(audience));
  const known = knownInvitations(raw);
  if (known.length === 0) return chosen.has(NO_INVITATION);
  return known.some((k) => chosen.has(k));
}

/** The label of a key ("Wedding + reception"), "No invitation set" for `none`, else the key itself. */
export function invitationLabel(key: string, list: readonly Invitation[] = INVITATIONS): string {
  if (key === NO_INVITATION) return NO_INVITATION_LABEL;
  return list.find((i) => i.key === key)?.label ?? key;
}

/** "Unknown invitation “family”. Use one of: marriage, reception, …" */
export function unknownInvitationMessage(unknown: readonly string[], keys: readonly string[] = INVITATION_KEYS): string {
  const names = unknown.map((k) => `“${k}”`).join(", ");
  return `Unknown invitation${unknown.length === 1 ? "" : "s"} ${names}. Use one of: ${keys.join(", ")}`;
}

/** Keys whose events widen the guest's date line (`extendsDates` in content/invitations.json). */
export const DATE_EXTENDING_INVITATIONS: readonly string[] = INVITATIONS.filter((i) => i.extendsDates).map((i) => i.key);
