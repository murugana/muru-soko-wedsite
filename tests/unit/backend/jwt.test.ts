import { describe, expect, it } from "vitest";
import {
  SESSION_MAX_AGE_SECONDS,
  clearSessionCookieHeader,
  getAuthSecret,
  readCookie,
  sessionCookieHeader,
  signSession,
  verifySession,
} from "@/server/auth";

const claims = { sub: "11111111-1111-4111-8111-111111111111", role: "admin" as const, tv: 3 };

describe("session JWT", () => {
  it("round-trips claims", async () => {
    const token = await signSession(claims);
    expect(await verifySession(token)).toEqual(claims);
  });

  it("uses HS256 and a 400-day expiry", async () => {
    const token = await signSession(claims, { now: new Date("2026-01-01T00:00:00Z") });
    const [header, payload] = token.split(".").slice(0, 2).map((p) => JSON.parse(Buffer.from(p, "base64url").toString()));
    expect(header.alg).toBe("HS256");
    expect(payload.exp - payload.iat).toBe(SESSION_MAX_AGE_SECONDS);
    expect(payload).toMatchObject({ sub: claims.sub, role: "admin", tv: 3 });
  });

  it("rejects expired tokens", async () => {
    const token = await signSession(claims, { expiresInSeconds: 60, now: new Date(Date.now() - 120_000) });
    expect(await verifySession(token)).toBeNull();
  });

  it("accepts a token right before expiry, rejects after", async () => {
    const now = new Date("2026-06-01T00:00:00Z");
    const token = await signSession(claims, { now });
    expect(await verifySession(token, { now: new Date(now.getTime() + 399 * 86400_000) })).not.toBeNull();
    expect(await verifySession(token, { now: new Date(now.getTime() + 401 * 86400_000) })).toBeNull();
  });

  it("rejects tampered payloads", async () => {
    const token = await signSession({ ...claims, role: "admin" });
    const [h, , s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: claims.sub, role: "admin", tv: 99, exp: 9999999999 })).toString("base64url");
    expect(await verifySession(`${h}.${forged}.${s}`)).toBeNull();
  });

  it("rejects tokens signed with another secret", async () => {
    const token = await signSession(claims, { secret: new TextEncoder().encode("x".repeat(40)) });
    expect(await verifySession(token)).toBeNull();
  });

  it("rejects garbage and alg=none", async () => {
    expect(await verifySession("not-a-jwt")).toBeNull();
    expect(await verifySession("")).toBeNull();
    const none = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: claims.sub, tv: 3 })).toString("base64url")}.`;
    expect(await verifySession(none)).toBeNull();
  });

  it("refuses a short secret in production", () => {
    const prevEnv = process.env.NODE_ENV;
    const prevSecret = process.env.AUTH_SECRET;
    try {
      (process.env as Record<string, string>).NODE_ENV = "production";
      process.env.AUTH_SECRET = "short";
      expect(() => getAuthSecret()).toThrow(/AUTH_SECRET/);
      delete process.env.AUTH_SECRET;
      expect(() => getAuthSecret()).toThrow(/AUTH_SECRET/);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = prevEnv;
      process.env.AUTH_SECRET = prevSecret;
    }
  });
});

describe("cookies", () => {
  it("builds an httpOnly lax cookie with a 400 day max-age", () => {
    const c = sessionCookieHeader("abc");
    expect(c).toContain("ms_session=abc");
    expect(c).toContain("HttpOnly");
    expect(c).toContain("SameSite=Lax");
    expect(c).toContain("Path=/");
    expect(c).toContain(`Max-Age=${400 * 86400}`);
    expect(clearSessionCookieHeader()).toContain("Max-Age=0");
  });

  it("reads a cookie from a Request", () => {
    const req = new Request("http://x/", { headers: { cookie: "a=1; ms_session=tok.en.x; b=2" } });
    expect(readCookie(req, "ms_session")).toBe("tok.en.x");
    expect(readCookie(req, "missing")).toBeNull();
  });
});
