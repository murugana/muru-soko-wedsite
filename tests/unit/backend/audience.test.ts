import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { eventVisibleTo, notificationAudienceMatches } from "@/server/audience";
import {
  canSeeEvent,
  effectiveInvitations,
  EVENT_INVITATION_KEYS,
  inNotificationAudience,
  INVITATION_KEYS,
  INVITATIONS,
  knownInvitations,
  parseInvitations,
  unknownInvitations,
} from "@/lib/invitations";
import { getInvitations } from "@/lib/content";
import seedEvents from "../../../content/seed/events.json";

const guest = (invitations: string[], role: "guest" | "admin" = "guest") => ({ role, invitations });

/** The seeded events' audiences (content/seed/events.json, same as drizzle/0008 for existing databases). */
const AUDIENCE: Record<string, string[]> = Object.fromEntries((seedEvents as { slug: string; audience: string[] }[]).map((e) => [e.slug, e.audience]));
const SLUGS = Object.keys(AUDIENCE);
const visible = (invitations: string[], role: "guest" | "admin" = "guest") => SLUGS.filter((s) => canSeeEvent(guest(invitations, role), AUDIENCE[s]));

describe("content/invitations.json", () => {
  it("lists the couple's invitations in order, with labels", () => {
    // "all" ("Everything") is retired: every invitation is a real one, and events can be for any of them.
    expect(INVITATION_KEYS).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
    expect(INVITATIONS.find((i) => i.key === "reception")?.label).toBe("Reception");
    expect(EVENT_INVITATION_KEYS).toEqual(INVITATION_KEYS);
  });

  it("is loaded by the typed content getter too (same list)", async () => {
    expect(await getInvitations()).toEqual(INVITATIONS);
  });

  it("rejects unusable lists", () => {
    expect(() => parseInvitations([])).toThrow(/non-empty/);
    expect(() => parseInvitations([{ key: "marriage", label: "x" }])).toThrow(/reception/);
    expect(() => parseInvitations([{ key: "Bad Key", label: "x" }])).toThrow(/key/);
    expect(() => parseInvitations([{ key: "mehendi", label: "a" }, { key: "mehendi", label: "b" }])).toThrow(/twice/);
    expect(() => parseInvitations([{ key: "none", label: "a" }])).toThrow(/reserved/);
    expect(() => parseInvitations([{ key: "all", label: "a" }, { key: "reception", label: "r" }])).toThrow(/reserved/);
    expect(() => parseInvitations([{ key: "mehendi", label: "" }, { key: "reception", label: "r" }])).toThrow(/label/);
    const raw = JSON.parse(fs.readFileSync(path.resolve("content/invitations.json"), "utf8"));
    expect(parseInvitations(raw)).toEqual(INVITATIONS);
  });

  it("every seeded event lists at least one real invitation", () => {
    for (const slug of SLUGS) {
      expect(AUDIENCE[slug].length, slug).toBeGreaterThan(0);
      for (const k of AUDIENCE[slug]) expect(EVENT_INVITATION_KEYS, `${slug}: ${k}`).toContain(k);
    }
  });
});

describe("effective invitations", () => {
  it("no invitation (or only keys that are not on the list) → reception only", () => {
    expect(effectiveInvitations([])).toEqual(["reception"]);
    expect(effectiveInvitations(["family"])).toEqual(["reception"]);
    expect(effectiveInvitations(["Mehendi ", "family", "marriage"])).toEqual(["marriage", "mehendi"]);
    expect(knownInvitations(["MEHENDI", "mehendi"])).toEqual(["mehendi"]);
    expect(unknownInvitations(["family", "all"])).toEqual(["family"]);
  });

  it("a leftover retired `all` reads as every invitation on the list", () => {
    expect(knownInvitations(["all"])).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
    expect(effectiveInvitations(["mehendi", "ALL"])).toEqual(["marriage", "reception", "resort-events", "social-mixer", "mehendi"]);
  });
});

describe("event visibility matrix (seeded events)", () => {
  it.each([
    [["all"], ["mehendi", "welcome-mixer", "beach-games", "muhurtham", "wedding-lunch", "reception"]],
    [["marriage"], ["muhurtham", "wedding-lunch"]],
    [["marriage", "reception"], ["muhurtham", "wedding-lunch", "reception"]],
    [["reception"], ["reception"]],
    [[], ["reception"]], // no invitation set → reception only
    [["family"], ["reception"]], // an old free-form tag counts as nothing
    [["resort-events"], ["welcome-mixer", "beach-games"]],
    [["social-mixer"], ["welcome-mixer"]],
    [["mehendi"], ["mehendi"]], // invited to the Mehendi only, NOT implicitly to everything
    [["mehendi", "marriage"], ["mehendi", "muhurtham", "wedding-lunch"]],
    [["resort-events", "reception"], ["welcome-mixer", "beach-games", "reception"]],
    [["marriage", "reception", "resort-events", "social-mixer", "mehendi"], ["mehendi", "welcome-mixer", "beach-games", "muhurtham", "wedding-lunch", "reception"]],
  ])("%j sees %j", (invitations, slugs) => {
    expect(visible(invitations)).toEqual(slugs);
  });

  it("admins see every event, whatever their invitations", () => {
    expect(visible([], "admin")).toEqual(SLUGS);
    expect(eventVisibleTo(["anything"], guest([], "admin"))).toBe(true);
  });

  it("a leftover `all` sees every listed invitation's events; an empty audience is for no guest", () => {
    expect(canSeeEvent(guest(["all"]), ["mehendi"])).toBe(true);
    expect(canSeeEvent(guest(["all"]), [])).toBe(false);
    expect(canSeeEvent(guest(["marriage"]), [])).toBe(false);
    expect(canSeeEvent(guest([]), [])).toBe(false);
    expect(canSeeEvent(guest(["marriage"]), ["MARRIAGE"])).toBe(true);
    // The admin Test tab's private audience: no guest can see it.
    expect(canSeeEvent(guest(["all"]), ["admin-test"])).toBe(false);
    expect(canSeeEvent(guest(["marriage", "mehendi"]), ["admin-test"])).toBe(false);
  });
});

describe("notification audience (Admin → Notify: exact match)", () => {
  it("matches the guest's own keys exactly — no implicit reception", () => {
    expect(inNotificationAudience(["mehendi"], ["mehendi"])).toBe(true);
    expect(inNotificationAudience(["marriage"], ["mehendi"])).toBe(false);
    expect(inNotificationAudience(["mehendi", "marriage"], ["marriage"])).toBe(true);
    expect(inNotificationAudience([], ["reception"])).toBe(false);
    expect(inNotificationAudience(["reception"], ["reception"])).toBe(true);
    // A leftover `all` (guest or audience) is every invitation.
    expect(inNotificationAudience(["all"], ["mehendi"])).toBe(true);
    expect(inNotificationAudience(["reception"], ["all"])).toBe(true);
  });

  it("`none` = guests with no invitation set (or only old tags)", () => {
    expect(inNotificationAudience([], ["none"])).toBe(true);
    expect(inNotificationAudience(["family"], ["none"])).toBe(true);
    expect(inNotificationAudience(["reception"], ["none"])).toBe(false);
    expect(inNotificationAudience([], [])).toBe(false);
  });

  it("inbox: broadcasts by exact match; event updates / reminders by who can see the event; old rows for everyone", () => {
    expect(notificationAudienceMatches({ kind: "broadcast", audience: ["mehendi"] }, guest(["marriage"]))).toBe(false);
    expect(notificationAudienceMatches({ kind: "broadcast", audience: ["mehendi"] }, guest(["mehendi"]))).toBe(true);
    expect(notificationAudienceMatches({ kind: "broadcast", audience: ["none"] }, guest([]))).toBe(true);
    expect(notificationAudienceMatches({ kind: "reminder", audience: ["mehendi"] }, guest(["all"]))).toBe(true);
    expect(notificationAudienceMatches({ kind: "event-update", audience: ["reception"] }, guest([]))).toBe(true);
    expect(notificationAudienceMatches({ kind: "event-update", audience: ["mehendi"] }, guest(["marriage"]))).toBe(false);
    expect(notificationAudienceMatches({ kind: "broadcast", audience: [] }, guest([]))).toBe(true);
    expect(notificationAudienceMatches({ kind: "broadcast", audience: ["mehendi"] }, guest([], "admin"))).toBe(true);
  });
});
