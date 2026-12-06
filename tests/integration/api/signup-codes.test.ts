/**
 * Sign-up codes + /join (Release 3): admins make codes (managers see them), anyone with an active code joins with a
 * new party and is logged in with the welcome questions pending; who joined with which code is recorded (also people
 * they add from /party). Staff get one "guest-signup" notice per join.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests, notifications } from "@/server/db/schema";
import { clearDataCache } from "@/server/cache";
import { setPushSender } from "@/server/push";
import { GET as listCodes, POST as createCode } from "@/app/api/admin/signup-codes/route";
import { DELETE as deleteCode, PATCH as patchCode } from "@/app/api/admin/signup-codes/[id]/route";
import { POST as join } from "@/app/api/auth/join/route";
import { POST as finishWelcome } from "@/app/api/me/welcome/route";
import { GET as me } from "@/app/api/me/route";
import { POST as addMember } from "@/app/api/me/party/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { VIEW_AS_COOKIE } from "@/server/auth";
import type { SignupCode } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const person = (o: Record<string, unknown> = {}) => ({ code: "FAMILY26", firstName: "Kavya", lastName: "Joiner", phone: "+91 98765 43210", partyName: "The Joiner family", ...o });
const cookieOf = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("ms_session="))!.split(";")[0];
async function rows(kind: "guest-signup" | "guest-change") {
  const db = await getDb();
  return db.select().from(notifications).where(eq(notifications.kind, kind));
}

describe("sign-up codes and /join", () => {
  let admin: string;
  let manager: string;
  let family: SignupCode;
  let joined: string;
  let joinedId: string;

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    const r = await upsert(req("POST", "/x", { cookie: admin, body: { guests: [{ firstName: "Mani", lastName: "Manager", phone: "+91 90000 88888", role: "manager" }] } }));
    expect(r.status).toBe(200);
    manager = await loginAs("Manager", "8888");
    setPushSender(vi.fn(async () => ({})));
  });
  afterAll(() => setPushSender(null));

  it("only admins make codes (managers can list); custom codes are tidied, random ones are 6 safe characters", async () => {
    expect((await createCode(req("POST", "/x", { body: {} }))).status).toBe(401);
    expect((await createCode(req("POST", "/x", { cookie: manager, body: {} }))).status).toBe(403);
    const random = await createCode(req("POST", "/x", { cookie: admin, body: { label: "Friends" } }));
    expect(random.status).toBe(201);
    expect(((await random.json()).code as SignupCode).code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
    const res = await createCode(req("POST", "/x", { cookie: admin, body: { code: "family-26", label: "Family", invitations: ["marriage", "Reception"] } }));
    expect(res.status, await res.clone().text()).toBe(201);
    family = (await res.json()).code;
    expect(family).toMatchObject({ code: "FAMILY26", label: "Family", invitations: ["marriage", "reception"], active: true });
    expect((await createCode(req("POST", "/x", { cookie: admin, body: { code: "Family26" } }))).status).toBe(409);
    expect((await createCode(req("POST", "/x", { cookie: admin, body: { code: "ab" } }))).status).toBe(400);
    expect((await createCode(req("POST", "/x", { cookie: admin, body: { invitations: ["nope"] } }))).status).toBe(400);
    const list = await listCodes(req("GET", "/x", { cookie: manager }));
    expect(list.status).toBe(200);
    expect(((await list.json()).codes as SignupCode[]).map((c) => c.code)).toContain("FAMILY26");
    expect((await listCodes(req("GET", "/x", { cookie: await loginAs("Guest") }))).status).toBe(403);
  });

  it("a wrong code is refused (400 on the code field) and saves nothing", async () => {
    const res = await join(req("POST", "/x", { body: person({ code: "WRONG1" }) }));
    expect(res.status).toBe(400);
    expect((await res.json()).issues.code).toMatch(/doesn't work/);
    expect((await (await getDb()).select().from(guests).where(eq(guests.lastName, "Joiner"))).length).toBe(0);
    expect((await join(req("POST", "/x", { body: person({ phone: "12" }) }))).status).toBe(400);
  });

  it("joining creates the guest + new party with the code's invitations, logs them in, and tells staff once", async () => {
    const changesBefore = (await rows("guest-change")).length;
    const res = await join(req("POST", "/x", { body: person({ code: "family 26" }) }));
    expect(res.status, await res.clone().text()).toBe(201);
    joined = cookieOf(res);
    const profile = await (await me(req("GET", "/x", { cookie: joined }))).json();
    expect(profile.guest ?? profile).toMatchObject({ firstName: "Kavya", lastName: "Joiner", partyName: "The Joiner family", invitations: ["marriage", "reception"], welcomePending: true });
    const [row] = await (await getDb()).select().from(guests).where(eq(guests.lastName, "Joiner"));
    joinedId = row.id;
    expect(row).toMatchObject({ signupCodeId: family.id, welcomePending: true, role: "guest" });
    expect(row.lastLoginAt).not.toBeNull();
    const signups = await rows("guest-signup");
    expect(signups).toHaveLength(1);
    expect(signups[0].title).toBe("New sign-up");
    expect(signups[0].body).toBe("Kavya Joiner joined the guest list with code FAMILY26 – Family (The Joiner family).");
    expect(signups[0].recipientGuestIds).not.toContain(joinedId);
    expect(signups[0].recipientGuestIds.length).toBeGreaterThanOrEqual(2);
    expect((await rows("guest-change")).length).toBe(changesBefore);
  });

  it("the same name + phone again → log in instead; a taken party name → pick another", async () => {
    const again = await join(req("POST", "/x", { body: person({ partyName: "Another party" }) }));
    expect(again.status).toBe(409);
    expect((await again.json()).issues.loginInstead).toBeTruthy();
    const taken = await join(req("POST", "/x", { body: person({ firstName: "Ravi", phone: "+91 98765 00001", partyName: "the joiner  FAMILY" }) }));
    expect(taken.status).toBe(409);
    expect((await taken.json()).issues.partyName).toMatch(/already a party/);
  });

  it("people a joined guest adds from /party are recorded under the same code", async () => {
    const res = await addMember(req("POST", "/x", { cookie: joined, body: { firstName: "Tara", lastName: "Joiner", kid: true } }));
    expect(res.status, await res.clone().text()).toBe(201);
    const { addedId } = await res.json();
    const [row] = await (await getDb()).select().from(guests).where(eq(guests.id, addedId));
    expect(row).toMatchObject({ signupCodeId: family.id, welcomePending: false, partyName: "The Joiner family" });
  });

  it("finishing the welcome questions clears the flag; view-as can't", async () => {
    expect((await finishWelcome(req("POST", "/x", { cookie: `${admin}; ${VIEW_AS_COOKIE}=${joinedId}` }))).status).toBe(403);
    expect((await finishWelcome(req("POST", "/x", { cookie: joined }))).status).toBe(204);
    const [row] = await (await getDb()).select().from(guests).where(eq(guests.id, joinedId));
    expect(row.welcomePending).toBe(false);
  });

  it("a switched-off code stops working; a used code can't be deleted, an unused one can", async () => {
    const off = await patchCode(req("PATCH", "/x", { cookie: admin, body: { active: false } }), ctx(family.id));
    expect(off.status).toBe(200);
    expect((await off.json()).code.active).toBe(false);
    expect((await join(req("POST", "/x", { body: person({ firstName: "Nila", phone: "+91 98765 11111", partyName: "Nila's party" }) }))).status).toBe(400);
    expect((await patchCode(req("PATCH", "/x", { cookie: manager, body: { active: true } }), ctx(family.id))).status).toBe(403);
    expect((await deleteCode(req("DELETE", "/x", { cookie: admin }), ctx(family.id))).status).toBe(409);
    const spare = (await (await createCode(req("POST", "/x", { cookie: admin, body: {} }))).json()).code as SignupCode;
    expect((await deleteCode(req("DELETE", "/x", { cookie: admin }), ctx(spare.id))).status).toBe(204);
    expect((await deleteCode(req("DELETE", "/x", { cookie: admin }), ctx(spare.id))).status).toBe(404);
  });

  it("wrong codes are rate-limited per IP", async () => {
    const ip = "10.99.0.1";
    for (let i = 0; i < 10; i++) expect((await join(req("POST", "/x", { ip, body: person({ code: `BAD${i}XX` }) }))).status).toBe(400);
    expect((await join(req("POST", "/x", { ip, body: person({ code: "BADXXX" }) }))).status).toBe(429);
  });
});
