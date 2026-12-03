import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db";
import {
  RATE_LIMIT_MAX_FAILURES,
  RATE_LIMIT_MAX_FAILURES_PER_IP,
  isLoginRateLimited,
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

  it("10 failures lock that last name from that IP only (shared Wi-Fi: other guests still get in)", async () => {
    const now = new Date();
    for (let i = 0; i < RATE_LIMIT_MAX_FAILURES; i++) {
      expect(await login("Admin", "1234", "9.9.9.9", now)).toMatchObject({ ok: false, status: 401 });
    }
    // That name from that IP: locked, even with the right digits.
    expect(await login("Admin", "0000", "9.9.9.9", now)).toMatchObject({ ok: false, status: 429 });
    // Same name from another IP, and another name from the same IP: fine.
    expect(await login("Admin", "0000", "8.8.8.8", now)).toMatchObject({ ok: true });
    expect(await login("Guest", "0000", "9.9.9.9", now)).toMatchObject({ ok: true });
  });

  it("50 failures from one IP across names lock the IP for everyone", async () => {
    const now = new Date("2026-12-09T10:00:00Z");
    for (let i = 0; i < RATE_LIMIT_MAX_FAILURES_PER_IP - 1; i++) await recordLoginAttempt("4.4.4.4", `name${i}`, false, now);
    expect(await isLoginRateLimited("4.4.4.4", "fresh", now)).toBe(false);
    await recordLoginAttempt("4.4.4.4", "another", false, now);
    expect(await isLoginRateLimited("4.4.4.4", "fresh", now)).toBe(true);
    expect(await isLoginRateLimited("5.5.5.5", "fresh", now)).toBe(false);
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
