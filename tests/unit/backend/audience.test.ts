import { describe, expect, it } from "vitest";
import { audienceMatches } from "@/server/audience";

const guest = (tags: string[], role = "guest") => ({ role, tags });

describe("audienceMatches", () => {
  it("empty audience = everyone", () => {
    expect(audienceMatches([], guest([]))).toBe(true);
  });
  it("requires a shared tag", () => {
    expect(audienceMatches(["family"], guest(["family", "friends"]))).toBe(true);
    expect(audienceMatches(["family"], guest(["friends"]))).toBe(false);
    expect(audienceMatches(["family"], guest([]))).toBe(false);
  });
  it("is case-insensitive", () => {
    expect(audienceMatches(["Family"], guest(["family"]))).toBe(true);
  });
  it("admins see everything", () => {
    expect(audienceMatches(["bridal-party"], guest([], "admin"))).toBe(true);
  });
});
