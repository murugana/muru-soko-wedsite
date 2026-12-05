import { beforeAll, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db";
import { GET as listEvents, POST as createEvent } from "@/app/api/admin/events/route";
import { GET as listGuests, POST as createGuest } from "@/app/api/admin/guests/route";
import { PATCH as patchGuest, DELETE as deleteGuest } from "@/app/api/admin/guests/[id]/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { GET as listHotels, POST as createHotel } from "@/app/api/admin/hotels/route";
import { GET as listNotifications } from "@/app/api/admin/notifications/route";
import { POST as notify } from "@/app/api/admin/notify/route";
import { POST as arrivalReminder } from "@/app/api/admin/notify/arrival-reminder/route";
import { GET as getPartyRooms, POST as setPartyRooms } from "@/app/api/admin/parties/rooms/route";
import { GET as getRooms, POST as setRooms } from "@/app/api/admin/rooms/route";
import { GET as listTokens } from "@/app/api/admin/tokens/route";
import { GET as viewAsState, POST as startViewAs, DELETE as stopViewAs } from "@/app/api/admin/view-as/route";
import { GET as me } from "@/app/api/me/route";
import { GET as getArrival, PUT as putArrival } from "@/app/api/me/arrival/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { resolveViewer, VIEW_AS_COOKIE } from "@/server/auth";
import type { GuestRecord } from "@/lib/types";
import { ctx, eventBody, loginAs, req } from "./_helpers";

describe("manager role (sees admin, can't change anything)", () => {
  let admin: string;
  let manager: string;
  let managerId: string;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    const res = await createGuest(req("POST", "/x", { cookie: admin, body: { firstName: "Vee", lastName: "Manager", phone: "+1 555 000 4321", role: "manager" } }));
    expect(res.status, await res.clone().text()).toBe(201);
    managerId = (await res.json()).guest.id;
    manager = await loginAs("Manager", "4321");
  });

  it("logs in as a manager: session role manager, UI role cookie manager", async () => {
    const res = await me(req("GET", "/x", { cookie: manager }));
    expect((await res.json()).guest).toMatchObject({ role: "manager" });
  });

  it("can read every admin list except guest details", async () => {
    // Guest details (phones, logins, invitations) are admins-only: a manager could act on them.
    expect((await listGuests(req("GET", "/api/admin/guests", { cookie: manager }))).status).toBe(403);
    expect((await listGuests(req("GET", "/api/admin/guests", { cookie: admin }))).status).toBe(200);
    for (const [name, handler] of [
      ["events", listEvents],
      ["hotels", listHotels],
      ["notifications", listNotifications],
      ["party rooms", getPartyRooms],
      ["rooms", getRooms],
    ] as const) {
      const res = await handler(req("GET", "/api/admin/x", { cookie: manager }));
      expect(res.status, name).toBe(200);
    }
  });

  it("can remind guests who haven't added arrival details (dry run and send)", async () => {
    const dry = await arrivalReminder(req("POST", "/x", { cookie: manager, body: { dryRun: true } }));
    expect(dry.status, await dry.clone().text()).toBe(200);
    const preview = await dry.json();
    expect(preview.dryRun).toBe(true);
    expect(preview.counts.guests).toBeGreaterThan(0);
    const sent = await arrivalReminder(req("POST", "/x", { cookie: manager, body: {} }));
    expect(sent.status, await sent.clone().text()).toBe(200);
    expect((await sent.json()).notification).toMatchObject({ kind: "arrival-reminder" });
    // Guests still can't.
    const guest = await loginAs("Guest");
    expect((await arrivalReminder(req("POST", "/x", { cookie: guest, body: { dryRun: true } }))).status).toBe(403);
  });

  it("is refused (403) on every change, and nothing is saved", async () => {
    const before = (await (await listGuests(req("GET", "/x", { cookie: admin }))).json()).guests.length;
    const attempts: [string, Response][] = [
      ["create event", await createEvent(req("POST", "/x", { cookie: manager, body: eventBody() }))],
      ["create guest", await createGuest(req("POST", "/x", { cookie: manager, body: { firstName: "No", lastName: "Body", phone: "1111" } }))],
      ["upsert", await upsert(req("POST", "/x", { cookie: manager, body: { guests: [{ firstName: "No", lastName: "Body", phone: "1111" }] } }))],
      ["patch guest", await patchGuest(req("PATCH", "/x", { cookie: manager, body: { role: "admin" } }), ctx(managerId))],
      ["delete guest", await deleteGuest(req("DELETE", "/x", { cookie: manager }), ctx(managerId))],
      ["create hotel", await createHotel(req("POST", "/x", { cookie: manager, body: { name: "Nope Inn" } }))],
      ["notify", await notify(req("POST", "/x", { cookie: manager, body: { title: "Hi", body: "x", audience: ["all"] } }))],
      ["party rooms", await setPartyRooms(req("POST", "/x", { cookie: manager, body: { parties: [{ partyName: "Admin", rooms: [] }] } }))],
      ["rooms", await setRooms(req("POST", "/x", { cookie: manager, body: { rooms: [{ label: "99" }] } }))],
      ["tokens", await listTokens(req("GET", "/x", { cookie: manager }))],
      ["view as", await startViewAs(req("POST", "/x", { cookie: manager, body: { guestId: managerId } }))],
    ];
    for (const [name, res] of attempts) expect(res.status, name).toBe(403);
    const after = (await (await listGuests(req("GET", "/x", { cookie: admin }))).json()).guests as GuestRecord[];
    expect(after.length).toBe(before);
    expect(after.find((g) => g.id === managerId)?.role).toBe("manager");
  });

  it("guests still get 403 on admin reads", async () => {
    const guest = await loginAs("Guest");
    expect((await listGuests(req("GET", "/x", { cookie: guest }))).status).toBe(403);
  });

  it("an admin can't demote themselves to manager", async () => {
    const all = (await (await listGuests(req("GET", "/x", { cookie: admin }))).json()).guests as GuestRecord[];
    const me = all.find((g) => g.lastName === "Admin")!;
    expect((await patchGuest(req("PATCH", "/x", { cookie: admin, body: { role: "manager" } }), ctx(me.id))).status).toBe(400);
  });
});

describe("view as guest", () => {
  let admin: string;
  let guestId: string;
  let adminId: string;
  const withViewAs = (cookie: string, id: string) => `${cookie}; ${VIEW_AS_COOKIE}=${id}`;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    const all = (await (await listGuests(req("GET", "/x", { cookie: admin }))).json()).guests as GuestRecord[];
    guestId = all.find((g) => g.lastName === "Guest")!.id;
    adminId = all.find((g) => g.lastName === "Admin")!.id;
  });

  it("POST sets an HttpOnly cookie for that guest; DELETE clears it", async () => {
    const res = await startViewAs(req("POST", "/x", { cookie: admin, body: { guestId } }));
    expect(res.status).toBe(200);
    expect((await res.json()).guest).toMatchObject({ id: guestId, lastName: "Guest" });
    const cookie = res.headers.getSetCookie().find((c) => c.startsWith(`${VIEW_AS_COOKIE}=`))!;
    expect(cookie).toContain(guestId);
    expect(cookie).toContain("HttpOnly");
    const stop = await stopViewAs(req("DELETE", "/x", { cookie: admin }));
    expect(stop.status).toBe(204);
    expect(stop.headers.getSetCookie().find((c) => c.startsWith(`${VIEW_AS_COOKIE}=`))).toContain("Max-Age=0");
  });

  it("GET lists every other guest and who is being viewed (admins only)", async () => {
    const before = await (await viewAsState(req("GET", "/x", { cookie: admin }))).json();
    expect(before.current).toBeNull();
    expect(before.guests.map((g: { id: string }) => g.id)).toContain(guestId);
    expect(before.guests.map((g: { id: string }) => g.id)).not.toContain(adminId);
    const both = `${admin}; ${VIEW_AS_COOKIE}=${guestId}`;
    const during = await (await viewAsState(req("GET", "/x", { cookie: both }))).json();
    expect(during.current).toMatchObject({ id: guestId, name: "Test Guest" });
    const guest = await loginAs("Guest");
    expect((await viewAsState(req("GET", "/x", { cookie: guest }))).status).toBe(403);
    expect((await viewAsState(req("GET", "/x"))).status).toBe(401);
  });

  it("rejects yourself, unknown guests and bad ids", async () => {
    expect((await startViewAs(req("POST", "/x", { cookie: admin, body: { guestId: adminId } }))).status).toBe(400);
    expect((await startViewAs(req("POST", "/x", { cookie: admin, body: { guestId: "00000000-0000-4000-8000-000000000000" } }))).status).toBe(404);
    expect((await startViewAs(req("POST", "/x", { cookie: admin, body: { guestId: "nope" } }))).status).toBe(400);
  });

  it("guest reads answer as the viewed guest; writes are refused and change nothing", async () => {
    const cookie = withViewAs(admin, guestId);
    const meRes = await me(req("GET", "/x", { cookie }));
    expect((await meRes.json()).guest).toMatchObject({ id: guestId, lastName: "Guest" });
    expect((await getArrival(req("GET", "/x", { cookie }))).status).toBe(200);
    const put = await putArrival(req("PUT", "/x", { cookie, body: { selfArranged: true } }));
    expect(put.status).toBe(403);
    // Neither the guest nor the admin got an answer saved.
    const guest = await loginAs("Guest");
    expect((await (await getArrival(req("GET", "/x", { cookie: guest }))).json()).selfArranged).toBe(false);
    expect((await (await getArrival(req("GET", "/x", { cookie: admin }))).json()).selfArranged).toBe(false);
  });

  it("is ignored for non-admins (a guest's cookie can't make them someone else)", async () => {
    const guest = await loginAs("Guest");
    const { real, viewingAs, effective } = await resolveViewer(guest.split("=")[1], adminId);
    expect(real?.id).toBe(guestId);
    expect(viewingAs).toBeNull();
    expect(effective?.id).toBe(guestId);
    expect((await (await me(req("GET", "/x", { cookie: withViewAs(guest, adminId) }))).json()).guest.id).toBe(guestId);
  });

  it("logout clears it", async () => {
    const res = await logout(req("POST", "/x", { cookie: withViewAs(admin, guestId) }));
    expect(res.headers.getSetCookie().find((c) => c.startsWith(`${VIEW_AS_COOKIE}=`))).toContain("Max-Age=0");
  });
});
