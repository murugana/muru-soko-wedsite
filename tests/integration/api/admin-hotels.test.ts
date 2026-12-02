import { beforeAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { getDb, resetDbForTests } from "@/server/db";
import { GET as listHotels, POST as createHotel } from "@/app/api/admin/hotels/route";
import { DELETE as deleteHotel, PATCH as patchHotel } from "@/app/api/admin/hotels/[id]/route";
import { POST as createGuest } from "@/app/api/admin/guests/route";
import { POST as upsertGuests } from "@/app/api/admin/guests/upsert/route";
import { GET as me } from "@/app/api/me/route";
import type { GuestProfile, HotelRecord } from "@/lib/types";
import { ctx, loginAs, req } from "./_helpers";

const hotelBody = (o: Record<string, unknown> = {}) => ({
  name: "Seaside Inn",
  address: "1 Beach Road, Chennai",
  mapUrl: "https://maps.google.com/?q=Seaside+Inn",
  latitude: 12.8,
  longitude: 80.25,
  phone: "+91 44 0000 0000",
  ...o,
});

async function hotels(admin: string): Promise<HotelRecord[]> {
  return ((await (await listHotels(req("GET", "/api/admin/hotels", { cookie: admin }))).json()) as { hotels: HotelRecord[] }).hotels;
}

describe("admin hotels API", () => {
  let admin: string;
  let guest: string;

  beforeAll(async () => {
    await resetDbForTests();
    admin = await loginAs("Admin");
    guest = await loginAs("Guest");
  });

  it("requires an admin", async () => {
    expect((await listHotels(req("GET", "/x"))).status).toBe(401);
    expect((await listHotels(req("GET", "/x", { cookie: guest }))).status).toBe(403);
    expect((await createHotel(req("POST", "/x", { cookie: guest, body: hotelBody() }))).status).toBe(403);
  });

  it("the wedding venue exists, with details from content/site.json", async () => {
    const venue = (await hotels(admin)).find((h) => h.name === "Fortune Beach Resort, ECR Chennai");
    expect(venue?.address).toMatch(/East Coast Road/);
    expect(venue?.mapUrl).toMatch(/^https:\/\/maps\.google\.com/);
    expect(venue?.guests).toBeGreaterThanOrEqual(2); // the test accounts
  });

  it("creates, validates and rejects duplicates (ignoring case)", async () => {
    const res = await createHotel(req("POST", "/x", { cookie: admin, body: hotelBody() }));
    expect(res.status).toBe(201);
    const { hotel } = (await res.json()) as { hotel: HotelRecord };
    expect(hotel).toMatchObject({ name: "Seaside Inn", latitude: 12.8, longitude: 80.25, guests: 0 });

    const dup = await createHotel(req("POST", "/x", { cookie: admin, body: hotelBody({ name: "seaside inn" }) }));
    expect(dup.status).toBe(409);

    const bad = await createHotel(req("POST", "/x", { cookie: admin, body: hotelBody({ name: "X", mapUrl: "maps", latitude: 120 }) }));
    expect(bad.status).toBe(400);
    const { issues } = (await bad.json()) as { issues: Record<string, string> };
    expect(Object.keys(issues).sort()).toEqual(["latitude", "mapUrl"]);

    const half = await createHotel(req("POST", "/x", { cookie: admin, body: hotelBody({ name: "Half", longitude: null }) }));
    expect(half.status).toBe(400);
  });

  it("guests link to hotels by name, case-insensitively, and see the hotel's details", async () => {
    const res = await createGuest(
      req("POST", "/x", {
        cookie: admin,
        body: { firstName: "Hotel", lastName: "Linker", phone: "+1 555 000 4321", accommodation: { hotelName: "  SEASIDE inn " } },
      }),
    );
    expect(res.status).toBe(201);
    const { guest: created } = (await res.json()) as { guest: GuestProfile };
    expect(created.accommodation.hotelName).toBe("Seaside Inn");
    expect(created.accommodation.hotel?.address).toBe("1 Beach Road, Chennai");

    const cookie = await loginAs("Linker", "4321");
    const { guest: profile } = (await (await me(req("GET", "/api/me", { cookie }))).json()) as { guest: GuestProfile };
    expect(profile.accommodation.hotel).toMatchObject({ name: "Seaside Inn", latitude: 12.8, longitude: 80.25 });
  });

  it("an upsert with a new hotel name creates that hotel (details to fill in later)", async () => {
    const guests = [{ firstName: "New", lastName: "Hotelguest", phone: "+15550009876", hotelName: "Brand New Lodge" }];
    const res = await upsertGuests(req("POST", "/x", { cookie: admin, body: { guests } }));
    expect((await res.json()) as object).toMatchObject({ summary: { created: 1, errors: 0 }, results: [{ hotel: { name: "Brand New Lodge", status: "new" } }] });
    expect((await hotels(admin)).find((h) => h.name === "Brand New Lodge")).toMatchObject({ address: null, guests: 1 });
  });

  it("editing a hotel shows up for its guests right away; renaming carries them along", async () => {
    const seaside = (await hotels(admin)).find((h) => h.name === "Seaside Inn")!;
    const cookie = await loginAs("Linker", "4321");
    const profile = async () => ((await (await me(req("GET", "/api/me", { cookie }))).json()) as { guest: GuestProfile }).guest;
    await profile(); // warm the cache

    const res = await patchHotel(req("PATCH", "/x", { cookie: admin, body: { name: "Seaside Inn & Spa", address: "2 Beach Road" } }), ctx(seaside.id));
    expect(res.status).toBe(200);
    const after = await profile();
    expect(after.accommodation.hotelName).toBe("Seaside Inn & Spa");
    expect(after.accommodation.hotel?.address).toBe("2 Beach Road");
  });

  it("deleting a hotel unlinks its guests", async () => {
    const h = (await hotels(admin)).find((x) => x.name === "Brand New Lodge")!;
    expect((await deleteHotel(req("DELETE", "/x", { cookie: admin }), ctx(h.id))).status).toBe(204);
    expect((await deleteHotel(req("DELETE", "/x", { cookie: admin }), ctx(h.id))).status).toBe(404);
    const db = await getDb();
    const rows = await db.execute(sql`select hotel_name from guests where last_name = 'Hotelguest'`);
    expect((rows as unknown as { rows?: { hotel_name: string | null }[] }).rows?.[0]?.hotel_name ?? null).toBeNull();
  });

  it("raw SQL edits (e.g. the Supabase dashboard) also link to hotels", async () => {
    const db = await getDb();
    await db.execute(sql`update guests set hotel_name = 'FORTUNE BEACH RESORT, ECR CHENNAI' where last_name = 'Linker'`);
    const cookie = await loginAs("Linker", "4321");
    const { guest: p } = (await (await me(req("GET", "/api/me", { cookie }))).json()) as { guest: GuestProfile };
    expect(p.accommodation.hotelName).toBe("Fortune Beach Resort, ECR Chennai");
    expect(p.accommodation.hotel?.address).toMatch(/East Coast Road/);
  });
});
