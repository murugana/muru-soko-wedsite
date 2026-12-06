/**
 * Room list (POST/GET /api/admin/rooms) and putting guests in its rooms (guest upsert, `room`): auth, dry run,
 * add / update / unchanged / remove, all-or-nothing validation, labels matched ignoring case and spaces, room needs,
 * the room's extra bed (automatic for a 3rd adult or any kid, the admin can override; flagged until arranged) and
 * capacity (beds + extra bed; a warning, never refused).
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { clearDataCache, readVersions } from "@/server/cache";
import { listRooms } from "@/server/rooms";
import { GET as getRoomList, POST as postRooms } from "@/app/api/admin/rooms/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import type { GuestUpsertResponse, RoomsResponse, RoomWithGuests } from "@/lib/types";
import { loginAs, req } from "./_helpers";

const forty = () =>
  Array.from({ length: 40 }, (_, i) => ({ label: String(i + 1), floor: i < 20 ? 0 : 1 }));

describe("room list", () => {
  let admin: string;
  let guest: string;
  const rooms = (body: unknown, cookie = admin) => postRooms(req("POST", "/api/admin/rooms", { body, cookie }));
  const place = (guests: unknown[]) => upsert(req("POST", "/x", { cookie: admin, body: { guests } }));
  const plan = async () => ((await (await getRoomList(req("GET", "/x", { cookie: admin }))).json()) as { rooms: RoomWithGuests[] }).rooms;

  beforeAll(async () => {
    await resetDbForTests();
    clearDataCache();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
    const res = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: {
          guests: [
            { firstName: "Ram", lastName: "Jay", phone: "+91 90000 11111", partyName: "Ram's family", partyAdults: 6 },
            { firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", partyName: "The Iyers" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
  });
  beforeEach(async () => {
    const db = await getDb();
    await db.execute(sql`update guests set room_label = null`);
    await db.execute(sql`delete from rooms`);
    clearDataCache();
  });

  it("401 without a session, 403 for a guest", async () => {
    expect((await postRooms(req("POST", "/x", { body: { rooms: forty() } }))).status).toBe(401);
    expect((await rooms({ rooms: forty() }, guest)).status).toBe(403);
    expect((await getRoomList(req("GET", "/x", { cookie: guest }))).status).toBe(403);
  });

  it("dry run writes nothing; then adds 40 rooms (20 ground, 20 first); re-sending is unchanged", async () => {
    const v0 = await readVersions();
    const dry = (await (await rooms({ rooms: forty(), dryRun: true })).json()) as RoomsResponse;
    expect(dry.summary).toEqual({ added: 40, updated: 0, unchanged: 0, removed: 0, errors: 0 });
    expect(await listRooms()).toEqual([]);
    expect((await readVersions()).rooms).toBe(v0.rooms);

    const res = await rooms({ rooms: forty() });
    expect(res.status).toBe(200);
    const list = await listRooms();
    expect(list.map((r) => r.label)).toEqual(Array.from({ length: 40 }, (_, i) => String(i + 1)));
    expect(list.filter((r) => r.floor === 0)).toHaveLength(20);
    expect(list.filter((r) => r.floor === 1)).toHaveLength(20);
    expect(list[0]).toEqual({ label: "1", hotelName: null, floor: 0, bedType: null, extraBeds: 0, extraBedNeeded: null, maxAdults: 2, roomNumber: null, notes: null });

    const again = (await (await rooms({ rooms: forty() })).json()) as RoomsResponse;
    expect(again.summary.unchanged).toBe(40);
  });

  it("updates by label (ignoring case / spaces) with a field diff; bad rooms → 400, nothing saved", async () => {
    await rooms({ rooms: forty() });
    const up = (await (await rooms({ rooms: [{ label: " 7 ", floor: 0, bedType: "king", extraBeds: 1, roomNumber: "114" }] })).json()) as RoomsResponse;
    expect(up.results[0]).toMatchObject({ label: "7", action: "update", changes: { bedType: { from: null, to: "king" }, extraBeds: { from: 0, to: 1 }, roomNumber: { from: null, to: "114" } } });

    const bad = await rooms({ rooms: [{ label: "8", bedType: "queen" }, { label: "9", floor: -1 }, { label: "10", colour: "blue" }, { label: "41" }, { label: "41" }] });
    expect(bad.status).toBe(400);
    const data = (await bad.json()) as RoomsResponse;
    expect(data.summary.errors).toBe(4);
    expect(data.results[2].errors).toEqual({ colour: 'Unknown field "colour"' });
    expect(data.results[4].errors?.label).toMatch(/already in this request/);
    expect((await listRooms()).find((r) => r.label === "41")).toBeUndefined();
    expect((await rooms({})).status).toBe(400);
  });

  it("puts guests in rooms via the upsert (`room`, label ignoring case/spaces); unknown room is an error; GET shows each room's guests", async () => {
    await rooms({ rooms: [...forty().slice(0, 6), { label: "7", floor: 1, bedType: "king", extraBeds: 0, roomNumber: "114" }] });
    const unknown = (await (await place([{ firstName: "Ram", lastName: "Jay", phone: "+91 90000 11111", room: "99" }])).json()) as GuestUpsertResponse;
    expect(unknown.results[0].errors).toEqual({ room: 'There is no room "99" on the room list' });

    const res = await place([
      { firstName: "Ram", lastName: "Jay", phone: "+91 90000 11111", room: " 7" },
      { firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", room: "7" },
    ]);
    expect(res.status, await res.clone().text()).toBe(200);
    const data = (await res.json()) as GuestUpsertResponse;
    expect(data.results[0].changes?.room).toEqual({ from: null, to: "7" });
    expect(data.results[0].warnings).toBeUndefined();

    const list = await plan();
    const seven = list.find((r) => r.label === "7")!;
    expect(seven.guests.map((g) => g.name)).toEqual(["Ram Jay", "Asha Iyer"]);
    expect(seven).toMatchObject({ adults: 2, kids: 0, unmet: [], extraBed: { needed: false, auto: false } });
    expect(list.find((r) => r.label === "1")!.guests).toEqual([]);
  });

  it("removing a room makes its guests not roomed (with a warning)", async () => {
    await rooms({ rooms: forty().slice(0, 3) });
    expect((await place([{ firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", room: "3" }])).status).toBe(200);
    const dry = (await (await rooms({ remove: ["3"], dryRun: true })).json()) as RoomsResponse;
    expect(dry.results[0]).toMatchObject({ action: "remove", warnings: { label: "Asha Iyer is in it: they become not roomed" } });
    expect((await rooms({ remove: ["3", "nope"] })).status).toBe(400);
    expect((await listRooms()).map((r) => r.label)).toContain("3");

    expect((await rooms({ remove: ["3"] })).status).toBe(200);
    expect((await listRooms()).map((r) => r.label)).toEqual(["1", "2"]);
    const db = await getDb();
    const rows = await db.execute(sql`select room_label from guests where last_name = 'Iyer'`);
    expect((rows as unknown as { rows: { room_label: string | null }[] }).rows[0].room_label).toBeNull();
  });

  it("room needs: a room that doesn't fit warns; the room list shows needs; rooms-with apart is flagged", async () => {
    await rooms({ rooms: [{ label: "1", floor: 0, bedType: "king" }, { label: "2", floor: 1, bedType: "twin" }] });
    const bad = (await (
      await place([{ firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", floorNeed: "first", separateBeds: true, roomsWith: "Ram Jay", room: "1" }])
    ).json()) as GuestUpsertResponse;
    expect(bad.results[0].warnings?.room).toBe("On the ground floor — Asha Iyer needs the first floor; King bed — Asha Iyer needs separate beds");
    const good = (await (await place([{ firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", room: "2" }])).json()) as GuestUpsertResponse;
    expect(good.results[0].warnings?.room).toBeUndefined();

    const two = (await plan()).find((r) => r.label === "2")!;
    expect(two.guests.map((g) => [g.name, g.needs])).toEqual([["Asha Iyer", "first floor (one flight up), separate beds; rooms with Ram Jay"]]);
    expect(two.apart).toEqual(["Asha Iyer rooms with Ram Jay, who is not roomed yet"]);
  });

  it("extra bed: needed for a 3rd adult or any kid, flagged until arranged; the admin can say it isn't needed", async () => {
    await rooms({ rooms: [{ label: "1" }, { label: "2" }] });
    const res = await place([
      { firstName: "Ram", lastName: "Jay", phone: "+91 90000 11111", room: "1" },
      { firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", room: "1" },
      { firstName: "Kiran", lastName: "Jay", phone: null, partyName: "Ram's family", kid: true, room: "1" },
    ]);
    expect(res.status, await res.clone().text()).toBe(200);
    const data = (await res.json()) as GuestUpsertResponse;
    expect(data.results[2].warnings?.room).toBe("Room 1 needs an extra bed — not arranged with the hotel yet");
    let one = (await plan()).find((r) => r.label === "1")!;
    expect(one).toMatchObject({ adults: 2, kids: 1, extraBed: { needed: true, auto: true }, unmet: ["Extra bed needed — not arranged with the hotel yet"] });
    expect(one.overCapacity).toBeUndefined();

    // The hotel sets it up: no flag.
    await rooms({ rooms: [{ label: "1", extraBeds: 1 }] });
    one = (await plan()).find((r) => r.label === "1")!;
    expect(one).toMatchObject({ extraBed: { needed: true, auto: true }, unmet: [] });

    // A baby who doesn't need a bed: the admin says it isn't needed (kept while the room's guests change).
    const off = (await (await rooms({ rooms: [{ label: "1", extraBeds: 0, extraBedNeeded: false }] })).json()) as RoomsResponse;
    expect(off.results[0].changes).toMatchObject({ extraBeds: { from: 1, to: 0 }, extraBedNeeded: { from: null, to: false } });
    one = (await plan()).find((r) => r.label === "1")!;
    expect(one).toMatchObject({ extraBedNeeded: false, extraBed: { needed: false, auto: true }, unmet: [] });
    expect((await (await rooms({ rooms: [{ label: "1", extraBedNeeded: "no" }] })).json()).results[0].errors).toEqual({ extraBedNeeded: "extraBedNeeded must be true, false or null (automatic)" });

    // Two adults only: not needed (automatic).
    await place([{ firstName: "Kiran", lastName: "Jay", phone: null, room: "2" }]);
    await rooms({ rooms: [{ label: "1" }] });
    one = (await plan()).find((r) => r.label === "1")!;
    expect(one).toMatchObject({ extraBedNeeded: null, extraBed: { needed: false, auto: false }, unmet: [] });
  });

  it("capacity: the beds sleep 2 adults (editable) and the extra bed 1 adult or 2 kids; a fuller room is flagged, never refused", async () => {
    await rooms({ rooms: [{ label: "1" }, { label: "2", maxAdults: 3 }] });
    expect((await listRooms()).map((r) => [r.label, r.maxAdults])).toEqual([
      ["1", 2],
      ["2", 3],
    ]);
    expect((await rooms({ rooms: [{ label: "4", maxAdults: 0 }] })).status).toBe(400);
    expect((await rooms({ rooms: [{ label: "4", maxKids: 2 }] })).status).toBe(400);

    // 3 adults fit (the 3rd on the extra bed); a 4th is over capacity — a warning, saved anyway.
    const three = await place([
      { firstName: "Ram", lastName: "Jay", phone: "+91 90000 11111", room: "1" },
      { firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", room: "1" },
      { firstName: "Mala", lastName: "Jay", phone: null, partyName: "Ram's family", room: "1" },
    ]);
    expect(three.status, await three.clone().text()).toBe(200);
    let one = (await plan()).find((r) => r.label === "1")!;
    expect(one).toMatchObject({ adults: 3, kids: 0, extraBed: { needed: true, auto: true } });
    expect(one.overCapacity).toBeUndefined();

    const four = await place([{ firstName: "Gopi", lastName: "Jay", phone: null, partyName: "Ram's family", room: "1" }]);
    expect(four.status, await four.clone().text()).toBe(200);
    expect(((await four.json()) as GuestUpsertResponse).results[0].warnings?.room).toMatch(
      /^Room 1 is over capacity: 4 adults — room sleeps 2 adults \+ an extra bed \(1 adult or 2 kids\)/,
    );
    one = (await plan()).find((r) => r.label === "1")!;
    expect(one.guests).toHaveLength(4);
    expect(one.overCapacity).toBe("4 adults — room sleeps 2 adults + an extra bed (1 adult or 2 kids)");

    // Bigger beds clear it; smaller beds than the guests in it is a warning, saved.
    await rooms({ rooms: [{ label: "1", maxAdults: 3 }] });
    expect((await plan()).find((r) => r.label === "1")!.overCapacity).toBeUndefined();
    const shrink = (await (await rooms({ rooms: [{ label: "1", maxAdults: 1 }] })).json()) as RoomsResponse;
    expect(shrink.results[0]).toMatchObject({ action: "update", warnings: { maxAdults: "Room 1 is over capacity: 4 adults — room sleeps 1 adult + an extra bed (1 adult or 2 kids)" } });
    expect((await listRooms()).find((r) => r.label === "1")!.maxAdults).toBe(1);
  });
});
