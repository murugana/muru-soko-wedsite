/**
 * /calendar/:slug (.ics downloads; RSC-style auth via next/headers cookies) and the request clock test hook.
 * next/headers is mocked with a mutable cookie jar.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined) }),
}));

import { resetDbForTests } from "@/server/db";
import { setPushSender } from "@/server/push";
import { GET as calendar } from "@/app/calendar/[slug]/route";
import { POST as createEvent } from "@/app/api/admin/events/route";
import { POST as upsertGuests } from "@/app/api/admin/guests/upsert/route";
import { getRequestNow, TEST_NOW_COOKIE } from "@/server/clock";
import { eventBody, loginAs, req } from "./_helpers";

const slugCtx = (slug: string) => ({ params: Promise.resolve({ slug }) });
const useSession = (cookie: string | null) => {
  jar.clear();
  if (cookie) jar.set("ms_session", cookie.replace(/^ms_session=/, ""));
};

describe("/calendar/:slug", () => {
  let admin: string;
  let guest: string;
  let tagged: string;

  beforeAll(async () => {
    await resetDbForTests();
    setPushSender(async () => ({}));
    admin = await loginAs("Admin");
    const guests = [
      { firstName: "Tia", lastName: "Tagged", phone: "+15550001234", role: "guest", invitations: ["mehendi", "marriage"] },
      { firstName: "Wes", lastName: "Wed", phone: "+15550005678", role: "guest", invitations: ["marriage"] },
    ];
    expect((await upsertGuests(req("POST", "/api/admin/guests/upsert", { cookie: admin, body: { guests } }))).status).toBe(200);
    guest = await loginAs("Wed", "5678");
    tagged = await loginAs("Tagged", "1234");
    for (const body of [
      eventBody({ slug: "open-dinner", title: "Open, Dinner; with \\ specials", startsAt: "2026-12-09T13:30:00.000Z" }),
      eventBody({ slug: "vip-brunch", title: "VIP Brunch", audience: ["mehendi"], startsAt: "2026-12-10T04:00:00.000Z", endsAt: null }),
      eventBody({ slug: "draft-thing", title: "Draft", published: false }),
    ]) {
      expect((await createEvent(req("POST", "/api/admin/events", { cookie: admin, body }))).status).toBe(201);
    }
  });

  it("redirects anonymous visitors to /login", async () => {
    useSession(null);
    const res = await calendar(new Request("http://localhost:3000/calendar/all"), slugCtx("all"));
    expect([302, 307]).toContain(res.status);
    expect(res.headers.get("location")).toBe("http://localhost:3000/login");
  });

  it("serves one event as an .ics attachment with escaped text", async () => {
    useSession(guest);
    const res = await calendar(new Request("http://localhost:3000/calendar/open-dinner"), slugCtx("open-dinner"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/calendar");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="open-dinner.ics"');
    expect(res.headers.get("cache-control")).toContain("no-store");
    const ics = await res.text();
    expect(ics).toContain("DTSTART:20261209T133000Z");
    expect(ics).toContain("SUMMARY:Open\\, Dinner\\; with \\\\ specials");
    expect(ics.split("BEGIN:VEVENT")).toHaveLength(2);
  });

  it("respects invitations and published state; 404 for unknown/hidden slugs", async () => {
    useSession(guest);
    expect((await calendar(new Request("http://x/calendar/vip-brunch"), slugCtx("vip-brunch"))).status).toBe(404);
    expect((await calendar(new Request("http://x/calendar/draft-thing"), slugCtx("draft-thing"))).status).toBe(404);
    expect((await calendar(new Request("http://x/calendar/nope"), slugCtx("nope"))).status).toBe(404);
    const all = await (await calendar(new Request("http://x/calendar/all"), slugCtx("all"))).text();
    expect(all).not.toContain("VIP Brunch");

    useSession(tagged);
    const vip = await calendar(new Request("http://x/calendar/vip-brunch"), slugCtx("vip-brunch"));
    expect(vip.status).toBe(200);
    // No end time → defaults to start + 2h.
    expect(await vip.text()).toContain("DTEND:20261210T060000Z");
    const allTagged = await (await calendar(new Request("http://x/calendar/all"), slugCtx("all"))).text();
    expect(allTagged).toContain("VIP Brunch");
    expect(res(allTagged)).toBe(2);
  });
});

const res = (ics: string) => ics.split("BEGIN:VEVENT").length - 1;

describe("getRequestNow (e2e time hook)", () => {
  it("ignores the cookie unless E2E_TIME_OVERRIDE=1", async () => {
    jar.clear();
    jar.set(TEST_NOW_COOKIE, encodeURIComponent("2026-12-09T08:00:00+05:30"));
    const before = Date.now();
    const t = await getRequestNow();
    expect(t).toBeGreaterThanOrEqual(before);

    process.env.E2E_TIME_OVERRIDE = "1";
    try {
      expect(await getRequestNow()).toBe(Date.parse("2026-12-09T02:30:00Z"));
      jar.set(TEST_NOW_COOKIE, "garbage");
      expect(await getRequestNow()).toBeGreaterThanOrEqual(before);
    } finally {
      delete process.env.E2E_TIME_OVERRIDE;
    }
  });
});
