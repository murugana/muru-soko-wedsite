/**
 * Admin → Guests → Sign-up codes: each code with who joined with it, grouped by party (pure; from the cached guest
 * list's `signupCodeId`, so no extra query). Parties and members in the order they joined.
 */
import { partyKey } from "./arrival";
import type { GuestRecord, SignupCode, SignupCodeSummary } from "./types";

export const NO_PARTY = "(no party)";

export function summarizeSignupCodes(codes: readonly SignupCode[], guests: readonly GuestRecord[]): SignupCodeSummary[] {
  return codes.map((code) => {
    const joined = guests.filter((g) => g.signupCodeId === code.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    const parties = new Map<string, SignupCodeSummary["parties"][number]>();
    for (const g of joined) {
      const key = partyKey(g.partyName) ?? `\u0000${g.id}`;
      if (!parties.has(key)) parties.set(key, { name: g.partyName?.trim() || NO_PARTY, members: [] });
      parties.get(key)!.members.push({ id: g.id, name: `${g.firstName} ${g.lastName}`.trim(), canLogin: !!g.phone, joinedAt: g.createdAt });
    }
    return { ...code, guestCount: joined.length, parties: [...parties.values()] };
  });
}

/** The link to share: `<origin>/join?code=ABC123`. */
export const joinLink = (origin: string, code: string) => `${origin.replace(/\/$/, "")}/join?code=${encodeURIComponent(code)}`;
