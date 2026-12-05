/**
 * Adults / kids in a party (the party's size is adults + kids; it isn't stored). Shared by the upsert procedure
 * (server), the admin guest form and grid, and the displays (guest /accommodation, admin Guests list, Directory).
 *
 * Rules (resolvePartyCounts — the ONE place they live):
 * - `partyAdults` / `partyKids` are whole numbers 0–50 (DB: nullable smallint, CHECK >= 0). Both null = not entered.
 * - They are a party fact: every member of a party holds the same counts (the DB trigger `guests_party_sync` copies a
 *   change to the whole party, and a guest joining a party takes its counts).
 * - Giving adults and/or kids sets both (adults + kids = 1–50). A side that is omitted keeps its stored value; when it
 *   has none: kids default to 0 ("2 adults" = a party of 2), while adults can't be guessed — kids alone on a guest
 *   whose adults are unknown is an error on `partyAdults`. `null` on one side while the other is a number = 0.
 * - `null` for both (or `null` for one with the other omitted) clears them.
 */
import uiJson from "../../content/ui.json";

export const MAX_PARTY_PEOPLE = 50;

export interface PartyCounts {
  partyAdults: number | null;
  partyKids: number | null;
}

/** The two parameters as the upsert procedure receives them: omitted = unchanged, null = clear. */
export type PartyCountsInput = { [K in keyof PartyCounts]?: PartyCounts[K] };

export const PARTY_COUNT_FIELDS = ["partyAdults", "partyKids"] as const;

/** The party's size: adults + kids; null when not entered. */
export function partySizeOf(c: PartyCounts): number | null {
  if (c.partyAdults == null && c.partyKids == null) return null;
  return (c.partyAdults ?? 0) + (c.partyKids ?? 0) || null;
}

/**
 * The party-count parameters + what is stored → the resulting values, or per-field errors. Nothing given → `{}`
 * (nothing changes). See the module comment for the rules.
 */
export function resolvePartyCounts(
  item: PartyCountsInput,
  existing?: PartyCounts | null,
): { set: Partial<PartyCounts> } | { errors: Record<string, string> } {
  const hasAdults = item.partyAdults !== undefined;
  const hasKids = item.partyKids !== undefined;
  if (!hasAdults && !hasKids) return { set: {} };
  const stored = { adults: existing?.partyAdults ?? null, kids: existing?.partyKids ?? null };

  const adultsNum = typeof item.partyAdults === "number";
  const kidsNum = typeof item.partyKids === "number";
  if (!adultsNum && !kidsNum) return { set: { partyAdults: null, partyKids: null } };

  let adults: number;
  if (adultsNum) adults = item.partyAdults!;
  else if (item.partyAdults === null) adults = 0;
  else if (stored.adults !== null) adults = stored.adults;
  else return { errors: { partyAdults: "Number of adults is required with the number of kids" } };
  const kids = kidsNum ? item.partyKids! : item.partyKids === null ? 0 : (stored.kids ?? 0);

  const total = adults + kids;
  const field = adultsNum ? "partyAdults" : "partyKids";
  if (total < 1) return { errors: { [field]: "A party needs at least 1 person (adults + kids)" } };
  if (total > MAX_PARTY_PEOPLE) return { errors: { [field]: `Adults + kids must be at most ${MAX_PARTY_PEOPLE}` } };
  return { set: { partyAdults: adults, partyKids: kids } };
}

/** Copy for the adults / kids line (content/ui.json → accommodation). `{n}` = the number. */
export interface PartyCountsCopy {
  partyAdult: string;
  partyAdults: string;
  partyKid: string;
  partyKids: string;
  /** Both parts: "{adults}, {kids}". */
  partySplit: string;
}

export const DEFAULT_PARTY_COUNTS_COPY: PartyCountsCopy = {
  partyAdult: uiJson.accommodation.partyAdult,
  partyAdults: uiJson.accommodation.partyAdults,
  partyKid: uiJson.accommodation.partyKid,
  partyKids: uiJson.accommodation.partyKids,
  partySplit: uiJson.accommodation.partySplit,
};

const fillN = (template: string, values: Record<string, string | number>) =>
  template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));

/**
 * "2 adults, 2 kids" / "1 adult, 1 kid" / "3 adults" (a zero side is left out). null when the split is unknown
 * (both null) or empty.
 */
export function partyCountsLabel(adults: number | null, kids: number | null, copy: PartyCountsCopy = DEFAULT_PARTY_COUNTS_COPY): string | null {
  if (adults == null && kids == null) return null;
  const a = adults ? fillN(adults === 1 ? copy.partyAdult : copy.partyAdults, { n: adults }) : null;
  const k = kids ? fillN(kids === 1 ? copy.partyKid : copy.partyKids, { n: kids }) : null;
  if (a && k) return fillN(copy.partySplit, { adults: a, kids: k });
  return a ?? k;
}
