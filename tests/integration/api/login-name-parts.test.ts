/**
 * Login with one part of a two- (or three-) word last name: "Viswanathan Thattamparambil" may sign in as the full
 * name, "Thattamparambil" or "Viswanathan"; the phone ending picks the party. Ambiguity never picks arbitrarily, the
 * 401 text and rate limit are unchanged, and the guest upsert procedure's login-key matching stays exact.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { LOGIN_FAILED_MESSAGE, RATE_LIMIT_MAX_FAILURES } from "@/server/auth";
import { normalizeLastName, phoneLast4 } from "@/server/normalize";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import type { GuestUpsertResponse } from "@/lib/types";
import { loginAs, req } from "./_helpers";

async function addGuest(firstName: string, lastName: string, phone: string): Promise<string> {
  const db = await getDb();
  const [row] = await db
    .insert(guests)
    .values({ firstName, lastName, lastNameNormalized: normalizeLastName(lastName), phone, phoneLast4: phoneLast4(phone)! })
    .returning({ id: guests.id });
  return row.id;
}

const login = async (lastName: string, phoneLast4: string, ip?: string) => {
  const res = await loginRoute(req("POST", "/api/auth/login", { body: { lastName, phoneLast4 }, ip }));
  return { status: res.status, body: (await res.json()) as { guest?: { id: string; firstName: string; lastName: string }; error?: string } };
};

describe("login with part of a multi-word last name", () => {
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    await resetDbForTests();
    ids.vt = await addGuest("Murali", "Viswanathan Thattamparambil", "+91 98400 14321");
    ids.gm = await addGuest("Gabriel", "García-Márquez", "+1 206 555 2468");
    ids.dlc = await addGuest("Juan", "de la Cruz", "+1 206 555 1357");
    // Same phone ending 7777: two guests share the word "Nair", and one of them is exactly "Nair".
    ids.pn = await addGuest("Priya", "Pillai Nair", "+91 90000 17777");
    ids.nair = await addGuest("Nisha", "Nair", "+91 90000 27777");
    ids.nk = await addGuest("Kiran", "Nair Kumar", "+91 90000 37777");
    // Same phone ending 8888: two guests share "Menon", neither is exactly "Menon".
    ids.am = await addGuest("Anil", "Anand Menon", "+91 90000 18888");
    ids.mr = await addGuest("Ravi", "Menon Raj", "+91 90000 28888");
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([
    "Viswanathan Thattamparambil",
    "viswanathan thattamparambil",
    "Viswanathan-Thattamparambil",
    "ViswanathanThattamparambil",
    "Thattamparambil",
    "  THATTAMPARAMBIL ",
    "Viswanathan",
  ])("two-word surname: %j + 4321 logs in", async (typed) => {
    const r = await login(typed, "4321");
    expect(r.status).toBe(200);
    expect(r.body.guest).toMatchObject({ id: ids.vt, lastName: "Viswanathan Thattamparambil" });
  });

  it.each(["Garcia", "márquez", "Garcia Marquez", "García-Márquez"])("hyphenated surname with accents: %j", async (typed) => {
    const r = await login(typed, "2468");
    expect(r.status).toBe(200);
    expect(r.body.guest?.id).toBe(ids.gm);
  });

  it.each(["de la Cruz", "Cruz", "la Cruz", "De La", "de", "la"])("three-word surname, contiguous run %j", async (typed) => {
    const r = await login(typed, "1357");
    expect(r.status).toBe(200);
    expect(r.body.guest?.id).toBe(ids.dlc);
  });

  it.each([
    ["Viswa", "4321"],
    ["Thattam", "4321"],
    ["Thattamparambil Viswanathan", "4321"],
    ["Thattamparambil", "4322"],
    ["Garcia", "4321"],
    ["de Cruz", "1357"],
  ])("wrong part or wrong digits fail with the usual 401: %j + %s", async (typed, digits) => {
    const r = await login(typed, digits);
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: LOGIN_FAILED_MESSAGE });
  });

  it("an exact full-last-name match wins over partial matches with the same phone ending", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await login("Nair", "7777");
    expect(r.status).toBe(200);
    expect(r.body.guest?.id).toBe(ids.nair);
    expect(warn).not.toHaveBeenCalled();
    // The other two are still reachable by their unique parts / full names.
    expect((await login("Pillai", "7777")).body.guest?.id).toBe(ids.pn);
    expect((await login("Kumar", "7777")).body.guest?.id).toBe(ids.nk);
    expect((await login("Nair Kumar", "7777")).body.guest?.id).toBe(ids.nk);
  });

  it("ambiguous partial matches → the generic 401 (no hint that several exist), logged server-side", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await login("Menon", "8888");
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: LOGIN_FAILED_MESSAGE });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/\[login\] ambiguous last name "menon" with phone ending 8888: 2 guests match/);
    // Each can still sign in with their full name or a unique part.
    expect((await login("Anand Menon", "8888")).body.guest?.id).toBe(ids.am);
    expect((await login("Anand", "8888")).body.guest?.id).toBe(ids.am);
    expect((await login("Menon Raj", "8888")).body.guest?.id).toBe(ids.mr);
    expect((await login("Raj", "8888")).body.guest?.id).toBe(ids.mr);
  });

  it("single-word surnames and the test accounts behave as before", async () => {
    expect((await login("Guest", "0000")).body.guest?.lastName).toBe("Guest");
    expect((await login(" admin ", "0000")).body.guest?.lastName).toBe("Admin");
    expect((await login("Adm", "0000")).status).toBe(401);
  });

  it("rate limit: successful part logins don't count, failed ones (incl. ambiguous) do", async () => {
    const ip = "198.51.100.23";
    for (let i = 0; i < 3; i++) expect((await login("Thattamparambil", "4321", ip)).status).toBe(200);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await login("Menon", "8888", ip)).status).toBe(401);
    // Ambiguous part ("Viswa" matches several guests) fails and counts for that name from this IP.
    for (let i = 0; i < RATE_LIMIT_MAX_FAILURES; i++) expect((await login("Viswa", "4321", ip)).status).toBe(401);
    // Other names from the same IP (shared Wi-Fi) still get in.
    expect((await login("Thattamparambil", "4321", ip)).status).toBe(200);
    const blocked = await login("Viswa", "4321", ip);
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toMatch(/Too many attempts/);
  });

  it("the guest upsert procedure still matches the login key exactly (a surname part creates a new guest)", async () => {
    const admin = await loginAs("Admin");
    const res = await upsert(
      req("POST", "/api/admin/guests/upsert", {
        cookie: admin,
        body: { dryRun: true, guests: [{ firstName: "Murali", lastName: "Thattamparambil", phone: "+91 98400 14321" }] },
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as GuestUpsertResponse;
    expect(body.results[0].action).toBe("create");
    // The full name still finds the existing guest.
    const again = await upsert(
      req("POST", "/api/admin/guests/upsert", {
        cookie: admin,
        body: { dryRun: true, guests: [{ firstName: "Murali", lastName: "viswanathan-thattamparambil", phone: "+91 98400 14321" }] },
      }),
    );
    const b2 = (await again.json()) as GuestUpsertResponse;
    expect(b2.results[0]).toMatchObject({ guestId: ids.vt });
    expect(b2.results[0].action).not.toBe("create");
  });

  it("login records last_login_at on the matched guest", async () => {
    await login("Viswanathan", "4321");
    const db = await getDb();
    const [row] = await db.select({ at: guests.lastLoginAt }).from(guests).where(eq(guests.id, ids.vt));
    expect(row.at).toBeInstanceOf(Date);
  });
});
