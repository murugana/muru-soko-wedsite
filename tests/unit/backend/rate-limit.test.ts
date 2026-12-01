import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db";
import {
  RATE_LIMIT_MAX_FAILURES,
  clientIp,
  countRecentFailures,
  isRateLimited,
  login,
  recordLoginAttempt,
} from "@/server/auth";

describe("login rate limiter", () => {
  beforeEach(async () => {
    await resetDbForTests();
  });

  it("limits after 10 failures in 15 minutes per IP", async () => {
    const now = new Date("2026-12-09T10:00:00Z");
    for (let i = 0; i < RATE_LIMIT_MAX_FAILURES - 1; i++) await recordLoginAttempt("1.1.1.1", "x", false, now);
    expect(await isRateLimited("1.1.1.1", now)).toBe(false);
    await recordLoginAttempt("1.1.1.1", "x", false, now);
    expect(await isRateLimited("1.1.1.1", now)).toBe(true);
    expect(await isRateLimited("2.2.2.2", now)).toBe(false);
  });

  it("ignores successes and attempts older than the window", async () => {
    const now = new Date("2026-12-09T10:00:00Z");
    const old = new Date(now.getTime() - 16 * 60_000);
    for (let i = 0; i < 10; i++) await recordLoginAttempt("1.1.1.1", "x", false, old);
    for (let i = 0; i < 10; i++) await recordLoginAttempt("1.1.1.1", "x", true, now);
    expect(await countRecentFailures("1.1.1.1", now)).toBe(0);
    expect(await isRateLimited("1.1.1.1", now)).toBe(false);
  });

  it("returns 429 from login once limited, even for correct credentials", async () => {
    const now = new Date();
    for (let i = 0; i < 10; i++) {
      const r = await login("Nobody", "1234", "9.9.9.9", now);
      expect(r).toMatchObject({ ok: false, status: 401 });
    }
    expect(await login("Admin", "0000", "9.9.9.9", now)).toMatchObject({ ok: false, status: 429 });
    expect(await login("Admin", "0000", "8.8.8.8", now)).toMatchObject({ ok: true });
  });

  it("gives the same error for wrong name and wrong digits", async () => {
    const a = await login("Nobody", "0000", "3.3.3.3");
    const b = await login("Admin", "9999", "3.3.3.3");
    expect(a).toEqual(b);
  });
});

describe("clientIp", () => {
  it("prefers the first x-forwarded-for entry, then x-real-ip", () => {
    expect(clientIp(new Request("http://x", { headers: { "x-forwarded-for": "1.2.3.4, 10.0.0.1" } }))).toBe("1.2.3.4");
    expect(clientIp(new Request("http://x", { headers: { "x-real-ip": "5.6.7.8" } }))).toBe("5.6.7.8");
    expect(clientIp(new Request("http://x"))).toBe("unknown");
  });
});
