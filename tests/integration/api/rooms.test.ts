/**
 * Room list (POST/GET /api/admin/rooms) and assigning party rooms to it (party rooms procedure, `room`): auth, dry
 * run, add / update / unchanged / remove, all-or-nothing validation, labels matched ignoring case and spaces, shared
 * rooms, warnings, and the cached reads guests and admins use.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { clearDataCache, readVersions } from "@/server/cache";
import { getPartyRooms, getRoomShares, listRoomLinks } from "@/server/party-rooms";
import { listRooms } from "@/server/rooms";
import { GET as getRoomList, POST as postRooms } from "@/app/api/admin/rooms/route";
import { POST as postPartyRooms } from "@/app/api/admin/parties/rooms/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import { effectiveRoom } from "@/lib/rooms";
import type { PartyRoomsResponse, RoomsResponse, RoomWithParties } from "@/lib/types";
import { loginAs, req } from "./_helpers";

const forty = () =>
  Array.from({ length: 40 }, (_, i) => ({ label: String(i + 1), floor: i < 20 ? 0 : 1 }));

describe("room list", () => {
  let admin: string;
  let guest: string;
  const rooms = (body: unknown, cookie = admin) => postRooms(req("POST", "/api/admin/rooms", { body, cookie }));
  const partyRooms = (body: unknown) => postPartyRooms(req("POST", "/api/admin/parties/rooms", { body, cookie: admin }));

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
            { firstName: "Ram", lastName: "Jay", phone: "+91 90000 11111", partyName: "Ram's family", partySize: 6 },
            { firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", partyName: "The Iyers" },
          ],
        },
      }),
    );
    expect(res.status, await res.clone().text()).toBe(200);
  });
  beforeEach(async () => {
    const db = await getDb();
    await db.execute(sql`delete from party_rooms`);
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
    expect(list[0]).toEqual({ label: "1", hotelName: null, floor: 0, bedType: null, extraBeds: 0, maxAdults: 2, maxKids: 2, roomNumber: null, notes: null });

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

  it("assigns party rooms by label; unknown label is an error; extra-bed warning; shared room; guests see the room's details", async () => {
    await rooms({ rooms: [...forty().slice(0, 6), { label: "7", floor: 1, bedType: "king", extraBeds: 0, roomNumber: "114" }] });
    const unknown = (await (await partyRooms({ parties: [{ partyName: "Ram's family", rooms: [{ room: "99" }] }] })).json()) as PartyRoomsResponse;
    expect(unknown.results[0].errors).toEqual({ "rooms.0.room": expect.stringMatching(/no room "99"/) });

    const res = await partyRooms({
      parties: [
        { partyName: "Ram's family", rooms: [{ occupants: "Ram, Divya, 2 kids", people: 4, extraBed: true, room: " 7" }, { occupants: "Parents", people: 2 }] },
        { partyName: "The Iyers", rooms: [{ occupants: "Asha", people: 1, room: "7" }] },
      ],
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as PartyRoomsResponse;
    expect(data.results[0].rooms[0].to?.room).toBe("7");
    expect(data.results[0].warnings).toMatchObject({ "rooms.0.room": expect.stringMatching(/also assigned to Asha \(The Iyers\)/), "rooms.0.extraBed": expect.stringMatching(/room 7 has none/) });

    // Guest view: the room-list room's hotel number and floor; shares link through the label.
    const [first] = await getPartyRooms("Ram's family");
    const seen = effectiveRoom(first, Object.fromEntries((await listRooms()).map((r) => [r.label, r])));
    expect(seen).toMatchObject({ roomNumber: "114", listed: { floor: 1, extraBeds: 0 } });
    expect((await getRoomShares("Ram's family"))[0]).toEqual([expect.objectContaining({ partyName: "The Iyers", occupants: "Asha" })]);

    // Admin GET: each room with its party rooms.
    const list = ((await (await getRoomList(req("GET", "/x", { cookie: admin }))).json()) as { rooms: RoomWithParties[] }).rooms;
    const seven = list.find((r) => r.label === "7")!;
    expect(seven.entries.map((e) => e.partyName).sort()).toEqual(["Ram's family", "The Iyers"]);
    expect(seven.people).toBe(5);
    expect(list.find((r) => r.label === "1")!.entries).toEqual([]);
    expect((await listRoomLinks()).list.find((l) => l.room === "7")?.roomNumber).toBe("114");
  });

  it("removing a room unassigns its party rooms (with a warning)", async () => {
    await rooms({ rooms: forty().slice(0, 3) });
    await partyRooms({ parties: [{ partyName: "The Iyers", rooms: [{ occupants: "Asha", room: "3" }] }] });
    const dry = (await (await rooms({ remove: ["3"], dryRun: true })).json()) as RoomsResponse;
    expect(dry.results[0]).toMatchObject({ action: "remove", warnings: { label: expect.stringMatching(/the iyers/) } });
    expect((await rooms({ remove: ["3", "nope"] })).status).toBe(400);
    expect((await listRooms()).map((r) => r.label)).toContain("3");

    expect((await rooms({ remove: ["3"] })).status).toBe(200);
    expect((await listRooms()).map((r) => r.label)).toEqual(["1", "2"]);
    expect((await getPartyRooms("The Iyers"))[0]).toMatchObject({ occupants: "Asha", room: null });
  });

  it("guests' room needs: a picked room that doesn't fit warns; the room list shows needs and flags; rooms-with joins rooms", async () => {
    await rooms({ rooms: [{ label: "1", floor: 0, bedType: "king" }, { label: "2", floor: 1, bedType: "twin" }] });
    const needs = await upsert(
      req("POST", "/x", {
        cookie: admin,
        body: { guests: [{ firstName: "Asha", lastName: "Iyer", phone: "+91 90000 33333", floorNeed: "first", separateBeds: true, roomsWith: "Ram Jay" }] },
      }),
    );
    expect(needs.status, await needs.clone().text()).toBe(200);

    const bad = (await (await partyRooms({ parties: [{ partyName: "The Iyers", rooms: [{ occupants: "Asha", room: "1" }] }] })).json()) as PartyRoomsResponse;
    expect(bad.results[0].warnings).toEqual({
      "rooms.0.needs": "Room 1: On the ground floor — Asha Iyer needs the first floor; King bed — Asha Iyer needs separate beds.",
    });
    const good = (await (await partyRooms({ parties: [{ partyName: "The Iyers", rooms: [{ occupants: "Asha", room: "2" }] }] })).json()) as PartyRoomsResponse;
    expect(good.results[0].warnings).toBeUndefined();

    // Ram's family has one room with no room picked: rooms-with puts it in Asha's room.
    await partyRooms({ parties: [{ partyName: "Ram's family", rooms: [{ occupants: "Ram" }] }] });
    const list = ((await (await getRoomList(req("GET", "/x", { cookie: admin }))).json()) as { rooms: RoomWithParties[] }).rooms;
    const two = list.find((r) => r.label === "2")!;
    expect(two.entries.map((e) => [e.partyName, e.needs, e.unmet])).toEqual([
      ["Ram's family", [], []],
      ["The Iyers", ["Asha Iyer: first floor (one flight up), separate beds; rooms with Ram Jay"], []],
    ]);
    expect((await getRoomShares("Ram's family"))[0]).toEqual([expect.objectContaining({ partyName: "The Iyers" })]);
  });

  it("maximum occupancy: defaults to 2 adults + 2 kids, editable; more people than a room holds warns and is flagged", async () => {
    await rooms({ rooms: [{ label: "1" }, { label: "2", maxAdults: 3, maxKids: 0 }] });
    expect((await listRooms()).map((r) => [r.label, r.maxAdults, r.maxKids])).toEqual([
      ["1", 2, 2],
      ["2", 3, 0],
    ]);
    expect((await rooms({ rooms: [{ label: "3", maxAdults: 0 }] })).status).toBe(400);

    const over = (await (await partyRooms({ parties: [{ partyName: "Ram's family", rooms: [{ occupants: "Ram, Divya, parents", people: 3, room: "1" }] }] })).json()) as PartyRoomsResponse;
    expect(over.results[0].warnings).toMatchObject({ "rooms.0.capacity": "Room 1: 3 adults — room holds 2 adults + 2 kids." });
    const list = ((await (await getRoomList(req("GET", "/x", { cookie: admin }))).json()) as { rooms: RoomWithParties[] }).rooms;
    expect(list.find((r) => r.label === "1")!.overCapacity).toBe("3 adults — room holds 2 adults + 2 kids");

    const fits = (await (await partyRooms({ parties: [{ partyName: "Ram's family", rooms: [{ occupants: "Ram, Divya, parents", people: 3, room: "2" }] }] })).json()) as PartyRoomsResponse;
    expect(fits.results[0].warnings?.["rooms.0.capacity"]).toBeUndefined();
  });
});
