/** Admin API tokens: create / list / revoke (browser session only) and Bearer auth on admin routes. */
import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { apiTokens, guests } from "@/server/db/schema";
import { hashToken } from "@/server/api-tokens";
import { RATE_LIMIT_MAX_FAILURES } from "@/server/auth";
import { GET as listTokens, POST as createToken } from "@/app/api/admin/tokens/route";
import { DELETE as revokeToken } from "@/app/api/admin/tokens/[id]/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { GET as listGuests, POST as createGuest } from "@/app/api/admin/guests/route";
import { GET as me } from "@/app/api/me/route";
import { GET as events } from "@/app/api/events/route";
import type { ApiTokenRecord } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

describe("admin API tokens", () => {
  let admin: string;
  let guest: string;
  let secret: string;
  let tokenId: string;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });

  it("only an admin (browser session) can create, list and revoke tokens", async () => {
    expect((await createToken(req("POST", "/x", { body: { name: "x" } }))).status).toBe(401);
    expect((await createToken(req("POST", "/x", { cookie: guest, body: { name: "x" } }))).status).toBe(403);
    expect((await listTokens(req("GET", "/x", { cookie: guest }))).status).toBe(403);
    expect((await createToken(req("POST", "/x", { cookie: admin, body: { name: " " } }))).status).toBe(400);
  });

  it("returns the secret only on creation; stores just its hash", async () => {
    const res = await createToken(req("POST", "/x", { cookie: admin, body: { name: "Claude" } }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { token: ApiTokenRecord; secret: string };
    secret = body.secret;
    tokenId = body.token.id;
    expect(secret).toMatch(/^mst_[A-Za-z0-9_-]{43}$/);
    expect(body.token).toMatchObject({ name: "Claude", prefix: secret.slice(0, 12), owner: { firstName: "Admin" }, lastUsedAt: null, revokedAt: null });

    const listed = await (await listTokens(req("GET", "/x", { cookie: admin }))).text();
    expect(listed).not.toContain(secret);
    expect(listed).not.toContain(hashToken(secret));
    expect(JSON.parse(listed).tokens).toHaveLength(1);

    const db = await getDb();
    const [row] = await db.select().from(apiTokens).where(eq(apiTokens.id, tokenId));
    expect(row.tokenHash).toBe(hashToken(secret));
    expect(JSON.stringify(row)).not.toContain(secret);
  });

  it("a valid token works on admin routes (dry run + apply) and records last use", async () => {
    const guests = [{ firstName: "Tom", lastName: "Token", phone: "+1 206 555 3131", hotelName: "Fortune Beach Resort, ECR Chennai" }];
    const dry = await upsert(req("POST", "/x", { headers: bearer(secret), body: { guests, dryRun: true } }));
    expect(dry.status).toBe(200);
    expect((await dry.json()).results[0].action).toBe("create");
    const real = await upsert(req("POST", "/x", { headers: bearer(secret), body: { guests } }));
    expect((await real.json()).summary.created).toBe(1);
    expect((await listGuests(req("GET", "/x", { headers: bearer(secret) }))).status).toBe(200);
    expect((await createGuest(req("POST", "/x", { headers: bearer(secret), body: { firstName: "Tia", lastName: "Token", phone: "5551" } }))).status).toBe(201);
    const [listed] = (await (await listTokens(req("GET", "/x", { cookie: admin }))).json()).tokens as ApiTokenRecord[];
    expect(listed.lastUsedAt).not.toBeNull();
  });

  it("is never a guest session, and can't manage tokens", async () => {
    expect((await me(req("GET", "/x", { headers: bearer(secret) }))).status).toBe(401);
    expect((await events(req("GET", "/x", { headers: bearer(secret) }))).status).toBe(401);
    expect((await listTokens(req("GET", "/x", { headers: bearer(secret) }))).status).toBe(401);
    expect((await createToken(req("POST", "/x", { headers: bearer(secret), body: { name: "more" } }))).status).toBe(401);
  });

  it("wrong or malformed tokens get 401; the cookie path still works", async () => {
    expect((await upsert(req("POST", "/x", { headers: bearer("mst_" + "A".repeat(43)), body: { guests: [{}] } }))).status).toBe(401);
    expect((await upsert(req("POST", "/x", { headers: bearer("nonsense"), body: { guests: [{}] } }))).status).toBe(401);
    expect((await upsert(req("POST", "/x", { headers: { authorization: "Bearer" }, body: { guests: [{}] } }))).status).toBe(401);
    expect((await upsert(req("POST", "/x", { cookie: admin, body: { guests: [{ lastName: "Token", phone: "3131" }], dryRun: true } }))).status).toBe(200);
  });

  it("rate-limits failed bearer attempts per IP", async () => {
    const ip = "10.99.0.1";
    for (let i = 0; i < RATE_LIMIT_MAX_FAILURES; i++)
      expect((await upsert(req("POST", "/x", { ip, headers: bearer("mst_" + "B".repeat(43)), body: { guests: [{}] } }))).status).toBe(401);
    // Even the right token is refused from that IP now.
    expect((await upsert(req("POST", "/x", { ip, headers: bearer(secret), body: { guests: [{}] } }))).status).toBe(429);
  });

  it("a token of a demoted admin gets 403 immediately; promoted again it works", async () => {
    const db = await getDb();
    await db.update(guests).set({ role: "guest" }).where(eq(guests.lastName, "Admin"));
    expect((await upsert(req("POST", "/x", { headers: bearer(secret), body: { guests: [{}] } }))).status).toBe(403);
    await db.update(guests).set({ role: "admin" }).where(eq(guests.lastName, "Admin"));
    expect((await listGuests(req("GET", "/x", { headers: bearer(secret) }))).status).toBe(200);
  });

  it("a revoked token gets 401; revoking is idempotent; unknown ids 404", async () => {
    expect((await revokeToken(req("DELETE", "/x", { cookie: guest }), ctx(tokenId))).status).toBe(403);
    expect((await revokeToken(req("DELETE", "/x", { cookie: admin }), ctx(tokenId))).status).toBe(204);
    expect((await revokeToken(req("DELETE", "/x", { cookie: admin }), ctx(tokenId))).status).toBe(204);
    expect((await revokeToken(req("DELETE", "/x", { cookie: admin }), ctx("00000000-0000-4000-8000-000000000000"))).status).toBe(404);
    expect((await upsert(req("POST", "/x", { headers: bearer(secret), body: { guests: [{}] } }))).status).toBe(401);
    const [listed] = (await (await listTokens(req("GET", "/x", { cookie: admin }))).json()).tokens as ApiTokenRecord[];
    expect(listed.revokedAt).not.toBeNull();
  });

  it("deleting the admin deletes their tokens", async () => {
    const res = await createToken(req("POST", "/x", { cookie: admin, body: { name: "Temp" } }));
    expect(res.status).toBe(201);
    const db = await getDb();
    await db.execute(sql`delete from guests where last_name = 'Admin'`);
    expect((await db.select().from(apiTokens)).length).toBe(0);
  });
});
