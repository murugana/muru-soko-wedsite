import { describe, expect, it } from "vitest";
import { joinLink, NO_PARTY, summarizeSignupCodes } from "@/lib/signup-codes";
import type { GuestRecord, SignupCode } from "@/lib/types";

const code = (id: string, c: string): SignupCode => ({ id, code: c, label: null, invitations: [], active: true, createdAt: "2026-12-01T00:00:00.000Z" });
const guest = (id: string, firstName: string, partyName: string | null, signupCodeId: string | null, createdAt: string, phone: string | null = "+1 555"): GuestRecord =>
  ({ id, firstName, lastName: "Lee", partyName, signupCodeId, createdAt, phone }) as GuestRecord;

describe("summarizeSignupCodes", () => {
  it("groups each code's guests by party (spelling ignored), in the order they joined", () => {
    const guests = [
      guest("g3", "Cara", "the lee  family", "c1", "2026-12-03T00:00:00.000Z", null),
      guest("g1", "Ann", "The Lee family", "c1", "2026-12-01T00:00:00.000Z"),
      guest("g2", "Bo", "Bo's party", "c1", "2026-12-02T00:00:00.000Z"),
      guest("g4", "Dev", null, "c1", "2026-12-04T00:00:00.000Z"),
      guest("g5", "Eli", "Admin added", null, "2026-12-05T00:00:00.000Z"),
    ];
    const [one, two] = summarizeSignupCodes([code("c1", "AAAA"), code("c2", "BBBB")], guests);
    expect(one.guestCount).toBe(4);
    expect(one.parties.map((p) => [p.name, p.members.map((m) => m.name)])).toEqual([
      ["The Lee family", ["Ann Lee", "Cara Lee"]],
      ["Bo's party", ["Bo Lee"]],
      [NO_PARTY, ["Dev Lee"]],
    ]);
    expect(one.parties[0].members[1]).toMatchObject({ canLogin: false, joinedAt: "2026-12-03T00:00:00.000Z" });
    expect(two).toMatchObject({ guestCount: 0, parties: [] });
  });

  it("joinLink", () => {
    expect(joinLink("https://example.app/", "AB12")).toBe("https://example.app/join?code=AB12");
  });
});
