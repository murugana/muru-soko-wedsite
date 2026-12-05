/**
 * The first time a guest turns notifications on, what is already in their inbox (sent while they had no device) is
 * pushed to that device — once per guest, oldest first, only what they are allowed to see.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { setPushSender } from "@/server/push";
import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as notify } from "@/app/api/admin/notify/route";
import { POST as upsertGuests } from "@/app/api/admin/guests/upsert/route";
import { eq } from "drizzle-orm";
import { loginAs, req } from "./_helpers";

const sub = (n: number) => ({ subscription: { endpoint: `https://push.example/backlog/${n}`, expirationTime: null, keys: { p256dh: "p", auth: "a" } } });

describe("push backlog on first registration", () => {
  let admin: string;
  const sender = vi.fn(async (_t: { endpoint: string }, _p: string): Promise<unknown> => ({}));
  const pushedTo = (endpoint: string) => sender.mock.calls.filter(([t]) => t.endpoint === endpoint).map(([, p]) => JSON.parse(p).title as string);

  beforeAll(async () => {
    await resetDbForTests();
    setPushSender(sender);
    admin = await loginAs("Admin");
    const res = await upsertGuests(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Bea", lastName: "Backlog", phone: "+15550001111", invitations: ["marriage"] },
            { firstName: "Mo", lastName: "Mehendi", phone: "+15550002222", invitations: ["mehendi"] },
          ],
        },
      }),
    );
    expect(res.status).toBe(200);
    // Sent before either guest has a device.
    for (const [title, audience] of [["First for weddings", ["marriage"]], ["Mehendi only", ["mehendi"]], ["Second for weddings", ["marriage"]]] as const) {
      expect((await notify(req("POST", "/x", { cookie: admin, body: { title, body: "Hi", audience } }))).status).toBe(200);
    }
  });
  afterAll(() => setPushSender(null));

  it("pushes the guest's inbox so far to their first device, oldest first, and only theirs", async () => {
    sender.mockClear();
    const bea = await loginAs("Backlog", "1111");
    expect((await subscribe(req("POST", "/x", { cookie: bea, body: sub(1) }))).status).toBe(201);
    await vi.waitFor(() => expect(pushedTo("https://push.example/backlog/1")).toHaveLength(2));
    expect(pushedTo("https://push.example/backlog/1")).toEqual(["First for weddings", "Second for weddings"]);
    const db = await getDb();
    const [row] = await db.select({ at: guests.pushBacklogSentAt }).from(guests).where(eq(guests.lastName, "Backlog"));
    expect(row.at).toBeInstanceOf(Date);
  });

  it("only once per guest: a second device, or registering again, gets nothing old", async () => {
    sender.mockClear();
    const bea = await loginAs("Backlog", "1111");
    expect((await subscribe(req("POST", "/x", { cookie: bea, body: sub(2) }))).status).toBe(201);
    expect((await subscribe(req("POST", "/x", { cookie: bea, body: sub(1) }))).status).toBe(201);
    await new Promise((r) => setTimeout(r, 50));
    expect(sender).not.toHaveBeenCalled();
  });

  it("each guest gets their own backlog", async () => {
    sender.mockClear();
    const mo = await loginAs("Mehendi", "2222");
    expect((await subscribe(req("POST", "/x", { cookie: mo, body: sub(3) }))).status).toBe(201);
    await vi.waitFor(() => expect(pushedTo("https://push.example/backlog/3")).toEqual(["Mehendi only"]));
  });
});
