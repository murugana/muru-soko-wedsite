/**
 * Party rooms procedure (POST /api/admin/parties/rooms): auth (session, API token, 401/403), dry run writes nothing,
 * apply + per-room diff, all-or-nothing, validation, and that cached reads (guest /accommodation, admin) see changes.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { guests } from "@/server/db/schema";
import { clearDataCache, readVersions } from "@/server/cache";
import { createApiToken, revokeApiToken } from "@/server/api-tokens";
import { getPartyRooms, getRoomShares, listPartyRooms, listRoomLinks } from "@/server/party-rooms";
import { GET as getRooms, POST as setRooms } from "@/app/api/admin/parties/rooms/route";
import { POST as upsert } from "@/app/api/admin/guests/upsert/route";
import type { PartyRoomsResponse, RoomListEntry } from "@/lib/types";
import { loginAs, req } from "./_helpers";

const post = (body: unknown, opts: { cookie?: string; headers?: Record<string, string> } = {}) => setRooms(req("POST", "/api/admin/parties/rooms", { body, ...opts }));
const TWO_ROOMS = [
  { roomNumber: "214", occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true },
  { occupants: "Parents: Raghavan & Lakshmi", people: 2 },
];

describe("party rooms procedure", () => {
  let admin: string;
  let guest: string;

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
            { firstName: "Ram", lastName: "Sharma", phone: "+91 90000 11111", partyName: "The Sharma family", partySize: 6 },
            { firstName: "Raghavan", lastName: "Sharma", phone: "+91 90000 22222", partyName: "the sharma  FAMILY" },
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
  });

  it("401 without a session, 403 for a guest, 401 for a wrong / revoked token; a valid admin token works", async () => {
    const body = { dryRun: true, parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] };
    expect((await post(body)).status).toBe(401);
    expect((await post(body, { cookie: guest })).status).toBe(403);
    expect((await getRooms(req("GET", "/x", { cookie: guest }))).status).toBe(403);
    expect((await post(body, { headers: { authorization: "Bearer mst_nope" } })).status).toBe(401);
    const db = await getDb();
    const [adminRow] = await db.select().from(guests).where(eq(guests.lastName, "Admin"));
    const { token, secret } = await createApiToken(adminRow.id, "rooms test");
    expect((await post(body, { headers: { authorization: `Bearer ${secret}` } })).status).toBe(200);
    await revokeApiToken(token.id);
    expect((await post(body, { headers: { authorization: `Bearer ${secret}` } })).status).toBe(401);
  });

  it("dry run previews the rooms per party and writes nothing (no data_versions bump)", async () => {
    const v0 = await readVersions();
    const res = await post({ dryRun: true, parties: [{ partyName: "THE SHARMA FAMILY", rooms: TWO_ROOMS }] }, { cookie: admin });
    expect(res.status).toBe(200);
    const data: PartyRoomsResponse = await res.json();
    expect(data.dryRun).toBe(true);
    expect(data.results[0]).toMatchObject({
      index: 0,
      action: "update",
      party: { name: "The Sharma family", key: "the sharma family", members: [{ firstName: "Raghavan" }, { firstName: "Ram" }] },
      rooms: [
        { index: 0, action: "add", from: null, to: { roomNumber: "214", occupants: "Ram, Priya + 2 kids", people: 4, extraBed: true, hotelName: null } },
        { index: 1, action: "add", to: { roomNumber: null, occupants: "Parents: Raghavan & Lakshmi", people: 2, extraBed: false } },
      ],
    });
    expect(data.summary).toEqual({ updated: 1, unchanged: 0, errors: 0, roomsAdded: 2, roomsUpdated: 0, roomsRemoved: 0 });
    expect((await readVersions()).party_rooms).toBe(v0.party_rooms);
    expect(await listPartyRooms()).toEqual({});
  });

  it("applies, reports later edits as a per-room diff, is idempotent, and [] removes every room", async () => {
    const apply = async (rooms: unknown[]) => {
      const res = await post({ parties: [{ partyName: "The Sharma family", rooms }] }, { cookie: admin });
      expect(res.status).toBe(200);
      return (await res.json()) as PartyRoomsResponse;
    };
    await apply(TWO_ROOMS);
    const listed = await (await getRooms(req("GET", "/x", { cookie: admin }))).json();
    expect(listed.rooms["the sharma family"].map((r: { roomNumber: string | null }) => r.roomNumber)).toEqual(["214", null]);

    expect((await apply(TWO_ROOMS)).results[0]).toMatchObject({ action: "unchanged", rooms: [{ action: "unchanged" }, { action: "unchanged" }] });

    const edited = await apply([TWO_ROOMS[0], { ...TWO_ROOMS[1], roomNumber: "215" }, { occupants: "Cousin Mani", people: 1 }]);
    expect(edited.results[0].rooms.map((c) => c.action)).toEqual(["unchanged", "update", "add"]);
    expect(edited.results[0].rooms[1].changes).toEqual({ roomNumber: { from: null, to: "215" } });
    expect((await listPartyRooms())["the sharma family"].map((r) => r.roomNumber)).toEqual(["214", "215", null]);

    const removed = await apply([]);
    expect(removed.results[0].rooms.map((c) => c.action)).toEqual(["remove", "remove", "remove"]);
    expect(removed.summary.roomsRemoved).toBe(3);
    expect(await listPartyRooms()).toEqual({});
  });

  it("all-or-nothing: an unknown party, a duplicate party or a bad room → 400 and nothing saved", async () => {
    const res = await post(
      {
        parties: [
          { partyName: "The Sharma family", rooms: TWO_ROOMS },
          { partyName: "The Sharmaa family", rooms: [] },
          { partyName: "the sharma family", rooms: [] },
          { partyName: "The Iyers", rooms: [{ people: 0, bed: "1" }] },
        ],
      },
      { cookie: admin },
    );
    expect(res.status).toBe(400);
    const data: PartyRoomsResponse = await res.json();
    expect(data.error).toMatch(/Nothing was saved: 3 parties have errors/);
    expect(data.results.map((r) => r.action)).toEqual(["update", "error", "error", "error"]);
    expect(data.results[1].errors).toEqual({ partyName: expect.stringMatching(/No guest is in a party called "The Sharmaa family"/) });
    expect(data.results[2].errors).toEqual({ partyName: "This party is already in row 1 of this request" });
    expect(data.results[3].errors).toEqual({ "rooms.0.bed": 'Unknown field "bed"', "rooms.0.people": expect.stringMatching(/at least 1/) });
    expect(await listPartyRooms()).toEqual({});
  });

  it("rejects a malformed body", async () => {
    expect((await post({ parties: [] }, { cookie: admin })).status).toBe(400);
    expect((await post("not json", { cookie: admin })).status).toBe(400);
    const res = await post({ dryRun: true, parties: [{ partyName: "The Iyers" }] }, { cookie: admin });
    expect(res.status).toBe(200); // dry run reports the error per party
    expect((await res.json()).results[0]).toMatchObject({ action: "error", errors: { rooms: expect.any(String) } });
  });

  it("cached reads see every change, from the procedure or straight SQL (data_versions trigger)", async () => {
    clearDataCache();
    expect(await getPartyRooms("The Sharma family")).toEqual([]);
    expect(await getPartyRooms(null)).toEqual([]);
    expect(await listPartyRooms()).toEqual({});
    await post({ parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] }, { cookie: admin });
    expect((await getPartyRooms("the  Sharma family")).map((r) => r.people)).toEqual([4, 2]);
    expect(Object.keys(await listPartyRooms())).toEqual(["the sharma family"]);
    const db = await getDb();
    await db.execute(sql`update party_rooms set room_number = '301' where sort = 1`);
    expect((await getPartyRooms("The Sharma family")).map((r) => r.roomNumber)).toEqual(["214", "301"]);
    expect((await listPartyRooms())["the sharma family"][1].roomNumber).toBe("301");
  });

  describe("shared rooms (same room number at the same hotel, across parties)", () => {
    it("a dry run warns (not an error) when a room number is used by another party; same party / other hotel / blank don't", async () => {
      await post({ parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] }, { cookie: admin });
      const v0 = await readVersions();
      const res = await post(
        {
          dryRun: true,
          parties: [
            {
              partyName: "The Iyers",
              rooms: [{ roomNumber: " 214 ", occupants: "Asha" }, { roomNumber: "214", hotelName: "Some Other Hotel" }, { occupants: "Nobody yet" }],
            },
          ],
        },
        { cookie: admin },
      );
      expect(res.status).toBe(200);
      const data: PartyRoomsResponse = await res.json();
      expect(data.results[0].action).toBe("update");
      expect(data.results[0].warnings).toEqual({
        "rooms.0.roomNumber": "Room 214 is also used by Ram, Priya + 2 kids (The Sharma family): both parties will see they share it.",
      });
      expect(data.summary.errors).toBe(0);
      expect((await readVersions()).party_rooms).toBe(v0.party_rooms);

      // The Sharmas re-sending their own list: no warning (their own room, no other party in it yet).
      const own: PartyRoomsResponse = await (await post({ dryRun: true, parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] }, { cookie: admin })).json();
      expect(own.results[0].warnings).toBeUndefined();

      // Both parties in one request: each is warned about the other (the state after the request).
      const both: PartyRoomsResponse = await (
        await post(
          {
            dryRun: true,
            parties: [
              { partyName: "The Sharma family", rooms: [{ roomNumber: "500", occupants: "Ram" }] },
              { partyName: "The Iyers", rooms: [{ roomNumber: "500", occupants: "Asha" }, { roomNumber: "214" }] },
            ],
          },
          { cookie: admin },
        )
      ).json();
      expect(both.results[0].warnings).toEqual({ "rooms.0.roomNumber": expect.stringContaining("also used by Asha (The Iyers)") });
      expect(both.results[1].warnings).toEqual({ "rooms.0.roomNumber": expect.stringContaining("also used by Ram (The Sharma family)") });
    });

    it("saving links both sides: GET returns shares + the room list; cached guest reads follow later changes (also raw SQL)", async () => {
      clearDataCache();
      await post({ parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] }, { cookie: admin });
      expect(await getRoomShares("The Iyers")).toEqual([]);
      const saved = await post({ parties: [{ partyName: "The Iyers", rooms: [{ roomNumber: "214", occupants: "Asha", people: 1 }] }] }, { cookie: admin });
      expect(saved.status).toBe(200);
      expect((await saved.json()).results[0].warnings).toEqual({ "rooms.0.roomNumber": expect.stringContaining("Room 214 is also used by") });

      const listed = await (await getRooms(req("GET", "/x", { cookie: admin }))).json();
      expect(listed.shares["the sharma family"]).toEqual([[{ partyKey: "the iyers", partyName: "The Iyers", roomIndex: 0, occupants: "Asha", people: 1 }], []]);
      expect(listed.shares["the iyers"]).toEqual([[{ partyKey: "the sharma family", partyName: "The Sharma family", roomIndex: 0, occupants: "Ram, Priya + 2 kids", people: 4 }]]);
      expect(listed.roomList.map((l: RoomListEntry) => [l.roomNumber, l.people, l.entries.map((e) => e.partyName)])).toEqual([
        ["214", 5, ["The Iyers", "The Sharma family"]],
        [null, 2, ["The Sharma family"]],
      ]);

      // Cached reads (guest page / admin) agree, and follow a change made straight in SQL (party_rooms stamp).
      expect((await getRoomShares("the  iyers"))[0].map((s) => s.occupants)).toEqual(["Ram, Priya + 2 kids"]);
      expect((await listRoomLinks()).list[0].entries).toHaveLength(2);
      const db = await getDb();
      await db.execute(sql`update party_rooms set room_number = '215' where party_key = 'the iyers'`);
      expect(await getRoomShares("The Iyers")).toEqual([[]]);
      expect((await getRoomShares("The Sharma family"))[0]).toEqual([]);
      expect((await listRoomLinks()).list.map((l) => l.roomNumber)).toEqual(["214", "215", null]);
      expect(await getRoomShares(null)).toEqual([]);
    });

    it("the party's own hotel counts: a party at another hotel doesn't share the resort's room 214", async () => {
      clearDataCache();
      await post({ parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] }, { cookie: admin });
      await post({ parties: [{ partyName: "The Iyers", rooms: [{ roomNumber: "214" }] }] }, { cookie: admin });
      expect((await getRoomShares("The Iyers"))[0]).toHaveLength(1);
      const db = await getDb();
      await db.execute(sql`insert into hotels (name) values ('Partner Hotel') on conflict do nothing`);
      await db.execute(sql`update guests set hotel_name = 'Partner Hotel' where party_name = 'The Iyers'`);
      expect((await getRoomShares("The Iyers"))[0]).toEqual([]); // guests stamp → reloaded
      const dry: PartyRoomsResponse = await (await post({ dryRun: true, parties: [{ partyName: "The Iyers", rooms: [{ roomNumber: "214" }] }] }, { cookie: admin })).json();
      expect(dry.results[0].warnings).toBeUndefined();
      await db.execute(sql`update guests set hotel_name = null where party_name = 'The Iyers'`);
      expect((await getRoomShares("The Iyers"))[0]).toHaveLength(1);
    });
  });

  it("needs and 'rooms with': validated, spelling normalised, saved, and the two parties share one Room list line", async () => {
    // Unknown party / own party / bad floor value → errors, nothing saved.
    const bad = await post({ parties: [{ partyName: "The Iyers", rooms: [{ occupants: "Asha", roomsWith: "The Nobodies" }] }] }, { cookie: admin });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as PartyRoomsResponse).results[0].errors).toEqual({ "rooms.0.roomsWith": 'No guest is in a party called "The Nobodies" — check the spelling' });
    const self = await post({ parties: [{ partyName: "The Iyers", rooms: [{ roomsWith: "the iyers" }] }], dryRun: true }, { cookie: admin });
    expect(((await self.json()) as PartyRoomsResponse).results[0].errors).toEqual({ "rooms.0.roomsWith": "A room can't room with its own party — name another party" });
    const floor = await post({ parties: [{ partyName: "The Iyers", rooms: [{ floorNeed: "top" }] }], dryRun: true }, { cookie: admin });
    expect(((await floor.json()) as PartyRoomsResponse).results[0].errors).toHaveProperty("rooms.0.floorNeed");

    // The Sharmas have two rooms: until one names the Iyers back, a dry run warns.
    await post({ parties: [{ partyName: "The Sharma family", rooms: TWO_ROOMS }] }, { cookie: admin });
    const unclear = await post({ parties: [{ partyName: "The Iyers", rooms: [{ occupants: "Asha", roomsWith: "the sharma family" }] }], dryRun: true }, { cookie: admin });
    const u = ((await unclear.json()) as PartyRoomsResponse).results[0];
    expect(u.rooms[0].to).toMatchObject({ roomsWith: "The Sharma family" }); // spelled like its members
    expect(u.warnings?.["rooms.0.roomsWith"]).toMatch(/The Sharma family has 2 rooms: set "Rooms with" on theirs too/);

    const ok = await post(
      {
        parties: [
          { partyName: "The Iyers", rooms: [{ occupants: "Asha", people: 1, roomsWith: "The Sharma family", floorNeed: "first", separateBeds: true }] },
          { partyName: "The Sharma family", rooms: [TWO_ROOMS[0], { ...TWO_ROOMS[1], roomsWith: "The Iyers" }] },
        ],
      },
      { cookie: admin },
    );
    expect(ok.status, await ok.clone().text()).toBe(200);
    clearDataCache();
    expect((await listPartyRooms())["the iyers"]).toEqual([expect.objectContaining({ floorNeed: "first", separateBeds: true, roomsWith: "The Sharma family" })]);
    const { list } = await listRoomLinks();
    const line = list.find((l: RoomListEntry) => l.entries.some((e) => e.partyKey === "the iyers"))!;
    expect(line.entries.map((e) => `${e.partyName}: ${e.occupants}`).sort()).toEqual(["The Iyers: Asha", "The Sharma family: Parents: Raghavan & Lakshmi"]);
    expect(line.entries.find((e) => e.partyKey === "the iyers")).toMatchObject({ floorNeed: "first", separateBeds: true });
    expect((await getRoomShares("The Iyers"))[0].map((s) => s.partyName)).toEqual(["The Sharma family"]);
  });
});

