/**
 * Upgrade-path tests for migrations that change existing data: start from an older schema with realistic rows,
 * apply the newer migrations, check the result. (A fresh database is covered by every other integration test.)
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const dir = path.join(process.cwd(), "drizzle");
const migrations = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort();

async function apply(db: PGlite, file: string) {
  const text = fs.readFileSync(path.join(dir, file), "utf8");
  for (const stmt of text.split("--> statement-breakpoint")) if (stmt.trim()) await db.exec(stmt);
}

async function dbAt(lastTag: string): Promise<PGlite> {
  const db = new PGlite();
  for (const f of migrations) {
    await apply(db, f);
    if (f.startsWith(lastTag)) break;
  }
  return db;
}

const rows = async <T,>(db: PGlite, q: string) => (await db.query<T>(q)).rows;

describe("0003_hotels on existing data", () => {
  it("turns guests' hotel names into hotels, merging case/space variants and clearing blanks", async () => {
    const db = await dbAt("0002");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,hotel_name) values
      ('a','A','a','1111','1111','Fortune ECR'),('b','B','b','2222','2222','fortune ecr '),('c','C','c','3333','3333','  '),('d','D','d','4444','4444','Taj')`);
    await apply(db, migrations.find((f) => f.startsWith("0003"))!);
    expect((await rows<{ name: string }>(db, "select name from hotels order by name")).map((r) => r.name)).toEqual(["Fortune ECR", "Taj"]);
    expect(await rows(db, "select last_name, hotel_name from guests order by last_name")).toEqual([
      { last_name: "A", hotel_name: "Fortune ECR" },
      { last_name: "B", hotel_name: "Fortune ECR" },
      { last_name: "C", hotel_name: null },
      { last_name: "D", hotel_name: "Taj" },
    ]);
  });
});

describe("0004_venue_and_mehendi on existing data", () => {
  async function before() {
    const db = await dbAt("0003");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,hotel_name) values ('a','A','a','1111','1111','Fortune ECR');
      insert into events (slug,title,category,venue_name,starts_at,on_property,reminder_sent_at)
      values ('mehendi-sangeet','Mehendi & Sangeet','wedding','Banquet Hall','2026-12-09T16:00:00+05:30',true, now());
      insert into events (slug,title,description,category,venue_name,starts_at)
      values ('beach-games','Beach Cricket','Team Seattle vs. Team Chennai. Bring sunscreen.','games','Beach','2026-12-09T09:30:00+05:30')`);
    return db;
  }
  const file = () => migrations.find((f) => f.startsWith("0004"))!;

  it("renames the resort (its guests follow) and makes Mehendi an invite-only event at home on Dec 8", async () => {
    const db = await before();
    await apply(db, file());
    await apply(db, file()); // safe to run twice
    expect(await rows(db, "select name from hotels")).toEqual([{ name: "Fortune Beach Resort, ECR Chennai" }]);
    expect(await rows(db, "select hotel_name from guests")).toEqual([{ hotel_name: "Fortune Beach Resort, ECR Chennai" }]);
    const [ev] = await rows<Record<string, unknown>>(
      db,
      "select slug, title, venue_address, on_property, starts_at, audience, reminder_sent_at from events where slug like 'mehendi%'",
    );
    expect(ev).toMatchObject({
      slug: "mehendi",
      title: "Mehendi",
      venue_address: "#2, First Cross St, Kalaimagal Nagar, Ekkattuthangal, Chennai 600032",
      on_property: false,
      audience: ["mehendi"],
      reminder_sent_at: null,
    });
    expect((ev.starts_at as Date).toISOString()).toBe("2026-12-08T10:30:00.000Z"); // 4:00 PM IST
    expect(await rows(db, "select description from events where slug = 'beach-games'")).toEqual([
      { description: "Team US vs. Team India. Bring sunscreen." },
    ]);
  });
});

describe("0007_arrival_self_and_recipients on existing data", () => {
  it("adds 'own way' to guests and recipient lists to notifications; older inserts keep working", async () => {
    const db = await dbAt("0006");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,arrival_flight,arrival_at) values ('a','A','a','1111','1111','EK 544', now());
      insert into notifications (title, body, kind, audience) values ('Hello', 'World', 'broadcast', '{family}')`);
    await apply(db, migrations.find((f) => f.startsWith("0007"))!);
    expect(await rows(db, "select arrival_flight, arrival_self_arranged from guests")).toEqual([{ arrival_flight: "EK 544", arrival_self_arranged: false }]);
    expect(await rows(db, "select title, audience, recipient_guest_ids from notifications")).toEqual([
      { title: "Hello", audience: ["family"], recipient_guest_ids: [] },
    ]);
    // Code from before this migration (no new columns in its INSERTs/UPDATEs) keeps working, incl. saving a flight
    // for a guest who said they'd make their own way (no constraint between the two).
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4) values ('b','B','b','2222','2222');
      insert into notifications (title, body, kind) values ('Old', 'Code', 'reminder');
      update guests set arrival_self_arranged = true where last_name = 'B';
      update guests set arrival_flight = 'QR 528', arrival_at = now() where last_name = 'B'`);
    expect(await rows(db, "select recipient_guest_ids from notifications where title = 'Old'")).toEqual([{ recipient_guest_ids: [] }]);
    // Writes to the new columns bump the data versions (cache invalidation).
    const version = async (key: string) => Number((await rows<{ version: number }>(db, `select version from data_versions where key = '${key}'`))[0].version);
    const [g, n] = [await version("guests"), await version("notifications")];
    await db.exec(`update guests set arrival_self_arranged = false; update notifications set recipient_guest_ids = array[gen_random_uuid()]`);
    expect(await version("guests")).toBeGreaterThan(g);
    expect(await version("notifications")).toBeGreaterThan(n);
  });
});

describe("0009_party_rooms on existing data", () => {
  it("adds an empty party_rooms table with a data_versions trigger, leaves guests' own rooms alone, and is idempotent", async () => {
    const before = migrations.filter((f) => f < "0009");
    const db = new PGlite();
    for (const f of before) await apply(db, f);
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,room_number,party_name,party_size,accommodation_notes)
      values ('a','A','a','1111','1111','101','The A family',5,'3 adults, 2 rooms')`);
    const file = migrations.find((f) => f.startsWith("0009"))!;
    await apply(db, file);
    await apply(db, file); // safe to run twice
    expect(await rows(db, "select room_number, party_name, party_size, accommodation_notes from guests")).toEqual([
      { room_number: "101", party_name: "The A family", party_size: 5, accommodation_notes: "3 adults, 2 rooms" },
    ]);
    expect(await rows(db, "select * from party_rooms")).toEqual([]);
    const version = async () => Number((await rows<{ version: number }>(db, "select version from data_versions where key = 'party_rooms'"))[0].version);
    const v0 = await version();
    await db.exec(`insert into party_rooms (party_key, room_number, people) values ('the a family', '101', 3), ('the a family', null, 2)`);
    const v1 = await version();
    expect(v1).toBeGreaterThan(v0);
    // One bump per statement (statement-level trigger), also for updates, deletes and truncate.
    expect(v1).toBe(v0 + 1);
    await db.exec(`update party_rooms set extra_bed = true; delete from party_rooms where room_number is null; truncate party_rooms`);
    expect(await version()).toBe(v1 + 3);
    expect(await rows(db, "select tgname from pg_trigger where tgname like 'party_rooms%' order by tgname")).toEqual([
      { tgname: "party_rooms_bump_data_version" },
      { tgname: "party_rooms_truncate_bump_data_version" },
    ]);
  });
});

describe("0010_party_adults_kids on existing data", () => {
  it("adds nullable adults / kids without touching existing guests, old inserts still work, and it is idempotent", async () => {
    const db = await dbAt("0009");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,party_name,party_size,extra_bed) values
      ('a','A','a','1111','1111','The A family',5,true),('b','B','b','2222','2222',null,null,false)`);
    const before = await rows(db, "select * from guests order by last_name");
    const file = migrations.find((f) => f.startsWith("0010"))!;
    await apply(db, file);
    await apply(db, file); // safe to run twice
    // Existing rows untouched (no backfill: the split of "5" is unknown).
    const after = await rows<Record<string, unknown>>(db, "select * from guests order by last_name");
    expect(after.map(({ party_adults, party_kids, ...rest }) => ({ rest, party_adults, party_kids }))).toEqual(
      before.map((rest) => ({ rest, party_adults: null, party_kids: null })),
    );
    // Code from before this migration (no new columns in its INSERT / UPDATE) keeps working.
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,party_size) values ('c','C','c','3333','3333',2);
      update guests set party_size = 6 where last_name = 'A'`);
    expect(await rows(db, "select last_name, party_size, party_adults, party_kids from guests order by last_name")).toEqual([
      { last_name: "A", party_size: 6, party_adults: null, party_kids: null },
      { last_name: "B", party_size: null, party_adults: null, party_kids: null },
      { last_name: "C", party_size: 2, party_adults: null, party_kids: null },
    ]);
    // New columns: whole numbers >= 0 (CHECK), and writes bump the guests data version (cache invalidation).
    const version = async () => Number((await rows<{ version: number }>(db, "select version from data_versions where key = 'guests'"))[0].version);
    const v = await version();
    await db.exec(`update guests set party_adults = 2, party_kids = 0 where last_name = 'C'`);
    expect(await version()).toBeGreaterThan(v);
    await expect(db.exec(`update guests set party_kids = -1 where last_name = 'C'`)).rejects.toThrow(/guests_party_kids_check/);
    await expect(db.exec(`update guests set party_adults = -1 where last_name = 'C'`)).rejects.toThrow(/guests_party_adults_check/);
    expect(await rows(db, "select conname from pg_constraint where conname like 'guests_party_%' order by conname")).toEqual([
      { conname: "guests_party_adults_check" },
      { conname: "guests_party_kids_check" },
    ]);
  });

  it("is registered in the drizzle journal after 0009, with a snapshot chained to 0009's", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const e9 = journal.entries.find((e) => e.tag.startsWith("0009"))!;
    const e10 = journal.entries.find((e) => e.tag === "0010_party_adults_kids")!;
    expect(e10.idx).toBe(10);
    expect(e10.when).toBeGreaterThan(e9.when);
    const snap = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `meta/${n}_snapshot.json`), "utf8"));
    expect(snap("0010").prevId).toBe(snap("0009").id);
    expect(Object.keys(snap("0010").tables["public.guests"].columns)).toEqual(expect.arrayContaining(["party_adults", "party_kids"]));
  });
});

describe("0011_guests_phone_last4_idx on existing data", () => {
  it("adds a phone-ending index without touching guests or the unique login key, and it is idempotent", async () => {
    const db = await dbAt("0010");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4) values
      ('a','Viswanathan Thattamparambil','viswanathanthattamparambil','+91 98400 14321','4321'),('b','B','b','2222','2222')`);
    const before = await rows(db, "select * from guests order by last_name");
    const file = migrations.find((f) => f.startsWith("0011"))!;
    await apply(db, file);
    await apply(db, file); // safe to run twice
    expect(await rows(db, "select * from guests order by last_name")).toEqual(before);
    expect(await rows(db, "select indexname from pg_indexes where tablename = 'guests' order by indexname")).toEqual(
      expect.arrayContaining([{ indexname: "guests_login_key" }, { indexname: "guests_phone_last4_idx" }]),
    );
    // The (last_name_normalized, phone_last4) key is still unique.
    await expect(
      db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4) values ('c','B','b','9992222','2222')`),
    ).rejects.toThrow(/guests_login_key/);
  });

  it("is registered in the drizzle journal after 0010, with a snapshot chained to 0010's", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const e10 = journal.entries.find((e) => e.tag.startsWith("0010"))!;
    const e11 = journal.entries.find((e) => e.tag === "0011_guests_phone_last4_idx")!;
    expect(e11.idx).toBe(11);
    expect(e11.when).toBeGreaterThan(e10.when);
    const snap = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `meta/${n}_snapshot.json`), "utf8"));
    expect(snap("0011").prevId).toBe(snap("0010").id);
    expect(Object.keys(snap("0011").tables["public.guests"].indexes)).toEqual(expect.arrayContaining(["guests_login_key", "guests_phone_last4_idx"]));
  });
});

describe("0005_party_and_arrival on existing data", () => {
  it("adds party and arrival columns without touching existing guests, and old-style inserts still work", async () => {
    const db = await dbAt("0004");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,room_number) values ('a','A','a','1111','1111','101')`);
    await apply(db, migrations.find((f) => f.startsWith("0005"))!);
    expect(
      await rows(db, "select last_name, room_number, party_name, party_size, extra_bed, arrival_flight, arrival_at, arrival_updated_at from guests"),
    ).toEqual([
      { last_name: "A", room_number: "101", party_name: null, party_size: null, extra_bed: false, arrival_flight: null, arrival_at: null, arrival_updated_at: null },
    ]);
    // Code from before this migration (no new columns in its INSERT) keeps working.
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4) values ('b','B','b','2222','2222')`);
    expect(await rows(db, "select extra_bed from guests where last_name = 'B'")).toEqual([{ extra_bed: false }]);
    // Writes to the new columns bump the guests data version (cache invalidation).
    const version = async () => Number((await rows<{ version: number }>(db, "select version from data_versions where key = 'guests'"))[0].version);
    const before = await version();
    await db.exec(`update guests set arrival_flight = 'EK 544', arrival_at = now() where last_name = 'A'`);
    expect(await version()).toBeGreaterThan(before);
  });
});

describe("0008_invitations on existing data", () => {
  it("fills empty event audiences by slug (others → marriage), leaves set audiences alone, and is safe to re-run", async () => {
    const db = await dbAt("0007");
    const ins = (slug: string, audience: string) =>
      `insert into events (slug,title,category,venue_name,starts_at,audience) values ('${slug}','${slug}','wedding','Hall','2026-12-09T10:00:00Z',${audience})`;
    await db.exec(
      [
        ins("mehendi", "array['mehendi']"),
        ins("welcome-mixer", "'{}'"),
        ins("beach-games", "'{}'"),
        ins("muhurtham", "'{}'"),
        ins("wedding-lunch", "'{}'"),
        ins("reception", "'{}'"),
        ins("haldi", "'{}'"),
        ins("cousins-night", "array['family']"),
      ].join(";"),
    );
    const before = await rows<{ updated_at: Date }>(db, "select updated_at from events where slug = 'mehendi'");
    const file = migrations.find((f) => f.startsWith("0008"))!;
    await apply(db, file);
    const audiences = async () =>
      Object.fromEntries((await rows<{ slug: string; audience: string[] }>(db, "select slug, audience from events")).map((r) => [r.slug, r.audience]));
    const expected = {
      mehendi: ["mehendi"],
      "welcome-mixer": ["resort-events", "social-mixer"],
      "beach-games": ["resort-events"],
      muhurtham: ["marriage"],
      "wedding-lunch": ["marriage"],
      reception: ["marriage", "reception"],
      haldi: ["marriage"], // any other event that was open to everyone: the safe default
      "cousins-night": ["family"], // already had an audience: unchanged
    };
    expect(await audiences()).toEqual(expected);
    expect(await rows(db, "select updated_at from events where slug = 'mehendi'")).toEqual(before);
    // Running it again changes nothing (only empty audiences are touched).
    await db.exec("update events set audience = array['reception'] where slug = 'reception'");
    await apply(db, file);
    expect(await audiences()).toEqual({ ...expected, reception: ["reception"] });
    // Writes bump the events data version (cache invalidation) — the trigger from 0002 still applies.
    const version = async () => Number((await rows<{ version: number }>(db, "select version from data_versions where key = 'events'"))[0].version);
    const v = await version();
    await db.exec(ins("new-open-event", "'{}'"));
    await apply(db, file);
    expect(await version()).toBeGreaterThan(v);
    expect((await audiences())["new-open-event"]).toEqual(["marriage"]);
  });

  it("matches content/seed/events.json for a fresh database", async () => {
    const seed = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content/seed/events.json"), "utf8")) as { slug: string; audience: string[] }[];
    const db = await dbAt("0007");
    for (const e of seed) await db.query("insert into events (slug,title,category,venue_name,starts_at) values ($1,$1,'wedding','Hall',now())", [e.slug]);
    await db.exec("update events set audience = array['mehendi'] where slug = 'mehendi'");
    await apply(db, migrations.find((f) => f.startsWith("0008"))!);
    // The Reception was later split off "marriage" (Wedding = ceremony + lunch); live data changed via the admin API.
    const at0008 = (e: { slug: string; audience: string[] }) => (e.slug === "reception" ? ["marriage", "reception"] : e.audience);
    for (const e of seed) expect((await rows<{ audience: string[] }>(db, `select audience from events where slug = '${e.slug}'`))[0].audience, e.slug).toEqual(at0008(e));
  });
});

describe("0014_retire_all_invitation on existing data", () => {
  it("gives every 'all' holder every other invitation (keeping their other keys), leaves the rest alone, and is idempotent", async () => {
    const db = await dbAt("0013");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,tags) values
      ('a','All','all','1111','1111','{all}'),
      ('b','Mix','mix','2222','2222','{mehendi,all,family}'),
      ('c','Wed','wed','3333','3333','{marriage}'),
      ('d','None','none','4444','4444','{}')`);
    const file = migrations.find((f) => f.startsWith("0014"))!;
    await apply(db, file);
    await apply(db, file); // safe to run twice
    const tags = Object.fromEntries(
      (await rows<{ last_name: string; tags: string[] }>(db, "select last_name, tags from guests")).map((r) => [r.last_name, [...r.tags].sort()]),
    );
    const every = ["marriage", "mehendi", "reception", "resort-events", "social-mixer"];
    expect(tags).toEqual({ All: every, Mix: [...every, "family"].sort(), Wed: ["marriage"], None: [] });
  });

  it("is registered in the drizzle journal after 0013, with a snapshot chained to 0013's", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const e13 = journal.entries.find((e) => e.tag.startsWith("0013"))!;
    const e14 = journal.entries.find((e) => e.tag === "0014_retire_all_invitation")!;
    expect(e14.idx).toBe(14);
    expect(e14.when).toBeGreaterThan(e13.when);
    const snap = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `meta/${n}_snapshot.json`), "utf8"));
    expect(snap("0014").prevId).toBe(snap("0013").id);
  });
});

describe("0015_guest_kid (kids, guests without a phone) on existing data", () => {
  it("adds guests.is_kid (false for every existing guest) and lets a guest have no phone (no login)", async () => {
    const db = await dbAt("0014");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4) values ('a','Old','old','1111','1111')`);
    await apply(db, migrations.find((f) => f.startsWith("0015"))!);
    expect(await rows<{ is_kid: boolean }>(db, "select is_kid from guests")).toEqual([{ is_kid: false }]);
    // Two no-login guests with the same last name don't collide on the login key (NULLs are distinct).
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized) values ('k1','Kid','kid'), ('k2','Kid','kid')`);
    expect((await rows<{ n: number }>(db, "select count(*)::int as n from guests where phone is null"))[0].n).toBe(2);
  });

  it("is registered in the drizzle journal after 0014, with a snapshot chained to 0014's", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const e14 = journal.entries.find((e) => e.tag.startsWith("0014"))!;
    const e15 = journal.entries.find((e) => e.tag === "0015_guest_kid")!;
    expect(e15.idx).toBe(15);
    expect(e15.when).toBeGreaterThan(e14.when);
    const snap = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `meta/${n}_snapshot.json`), "utf8"));
    expect(snap("0015").prevId).toBe(snap("0014").id);
  });
});

describe("0016_manager_and_support on existing data", () => {
  it("renames viewers to managers (others untouched) and adds the support tables, cascading with the guest", async () => {
    const db = await dbAt("0015");
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,role) values
      ('v','Viewer','viewer','1111','1111','viewer'), ('a','Admin','admin','2222','2222','admin'), ('g','Guest','guest','3333','3333','guest')`);
    await apply(db, migrations.find((f) => f.startsWith("0016"))!);
    expect(await rows<{ last_name: string; role: string }>(db, "select last_name, role from guests order by last_name")).toEqual([
      { last_name: "Admin", role: "admin" },
      { last_name: "Guest", role: "guest" },
      { last_name: "Viewer", role: "manager" },
    ]);
    await db.exec(`insert into support_requests (guest_id, subject) select id, 'Help' from guests where last_name = 'Guest'`);
    await db.exec(`insert into support_messages (request_id, author_id, author_name, body) select r.id, r.guest_id, 'g Guest', 'hi' from support_requests r`);
    expect(await rows<{ status: string }>(db, "select status from support_requests")).toEqual([{ status: "open" }]);
    await db.exec(`delete from guests where last_name = 'Guest'`);
    expect((await rows<{ n: number }>(db, "select count(*)::int as n from support_messages"))[0].n).toBe(0);
  });

  it("is registered in the drizzle journal after 0015, with a snapshot chained to 0015's", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const e15 = journal.entries.find((e) => e.tag === "0015_guest_kid")!;
    const e16 = journal.entries.find((e) => e.tag === "0016_manager_and_support")!;
    expect(e16.idx).toBe(16);
    expect(e16.when).toBeGreaterThan(e15.when);
    const snap = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `meta/${n}_snapshot.json`), "utf8"));
    expect(snap("0016").prevId).toBe(snap("0015").id);
  });
});


describe("0026_support_assignee_history on existing data", () => {
  it("builds each request's History from its messages and assigns it to its resolver, else the last helper who replied, else nobody", async () => {
    // Through the real migrator (0020 needs its transaction), up to 0025, then 0026.
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const os = await import("node:os");
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
    const upTo = (tag: string) => {
      const entries = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag.startsWith(tag)) + 1);
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
      fs.mkdirSync(path.join(folder, "meta"));
      for (const e of entries) fs.copyFileSync(path.join(dir, `${e.tag}.sql`), path.join(folder, `${e.tag}.sql`));
      fs.writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
      return folder;
    };
    const db = new PGlite();
    await migrate(drizzle(db), { migrationsFolder: upTo("0025_") });
    await db.exec(`insert into guests (first_name,last_name,last_name_normalized,phone,phone_last4,role) values
      ('a','Admin','admin','1111','1111','admin'), ('m','Manager','manager','2222','2222','manager'), ('g','Guest','guest','3333','3333','guest')`);
    const id = async (last: string) => (await rows<{ id: string }>(db, `select id from guests where last_name = '${last}'`))[0].id;
    const [admin, manager, guest] = [await id("Admin"), await id("Manager"), await id("Guest")];
    const t = (min: number) => `'2026-12-01T10:${String(min).padStart(2, "0")}:00Z'`;
    // A: replied by the manager, resolved by the admin, reopened by the guest. B: replied by the manager. C: no reply.
    await db.exec(`insert into support_requests (subject, guest_id, created_at, status, resolved_by_id) values
      ('A', '${guest}', ${t(0)}, 'open', null), ('B', '${guest}', ${t(0)}, 'open', null), ('C', '${guest}', ${t(0)}, 'open', null)`);
    const req = async (subject: string) => (await rows<{ id: string }>(db, `select id from support_requests where subject = '${subject}'`))[0].id;
    const [a, b, c] = [await req("A"), await req("B"), await req("C")];
    await db.exec(`update support_requests set resolved_by_id = '${admin}' where id = '${a}';
      insert into support_messages (request_id, author_id, author_name, author_staff, kind, body, created_at) values
      ('${a}', '${guest}', 'g Guest', false, 'message', 'help', ${t(0)}),
      ('${a}', '${manager}', 'm Manager', true, 'message', 'on it', ${t(1)}),
      ('${a}', '${admin}', 'a Admin', true, 'resolution', 'done', ${t(2)}),
      ('${a}', '${guest}', 'g Guest', false, 'reopened', 'again', ${t(3)}),
      ('${b}', '${guest}', 'g Guest', false, 'message', 'help', ${t(0)}),
      ('${b}', '${manager}', 'm Manager', true, 'message', 'on it', ${t(1)}),
      ('${c}', '${guest}', 'g Guest', false, 'message', 'help', ${t(0)})`);
    await migrate(drizzle(db), { migrationsFolder: upTo("0026_") });
    const hist = await rows<{ subject: string; kind: string; actor_name: string }>(
      db,
      "select r.subject, h.kind, h.actor_name from support_history h join support_requests r on r.id = h.request_id order by r.subject, h.created_at, h.seq",
    );
    expect(hist.map((h) => `${h.subject} ${h.kind} ${h.actor_name}`)).toEqual([
      "A created g Guest",
      "A replied m Manager",
      "A resolved a Admin",
      "A reopened g Guest",
      "B created g Guest",
      "B replied m Manager",
      "C created g Guest",
    ]);
    expect(await rows(db, "select subject, assignee_id from support_requests order by subject")).toEqual([
      { subject: "A", assignee_id: admin },
      { subject: "B", assignee_id: manager },
      { subject: "C", assignee_id: null },
    ]);
  });
});

describe("0028_enable_rls on existing data", () => {
  it("is registered in the drizzle journal after 0027, with a snapshot chained to 0027's", () => {
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };
    const e27 = journal.entries.find((e) => e.tag === "0027_treasure_hunt")!;
    const e28 = journal.entries.find((e) => e.tag === "0028_enable_rls")!;
    expect(e28.idx).toBe(28);
    expect(e28.when).toBeGreaterThan(e27.when);
    const snap = (n: string) => JSON.parse(fs.readFileSync(path.join(dir, `meta/${n}_snapshot.json`), "utf8"));
    expect(snap("0028").prevId).toBe(snap("0027").id);
    for (const t of Object.values(snap("0028").tables) as { isRLSEnabled: boolean }[]) expect(t.isRLSEnabled).toBe(true);
  });

  // Older data migrations use temporary tables that only live inside the migrator's transaction, so these tests
  // build their databases with the drizzle migrator rather than statement by statement.
  async function migrated(upToTag?: string) {
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const os = await import("node:os");
    const client = new PGlite();
    const db = drizzle(client);
    const upgrade = async (tag?: string) => {
      if (!tag) return migrate(db, { migrationsFolder: dir });
      const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
      const entries = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag.startsWith(tag)) + 1);
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
      fs.mkdirSync(path.join(folder, "meta"));
      for (const e of entries) fs.copyFileSync(path.join(dir, `${e.tag}.sql`), path.join(folder, `${e.tag}.sql`));
      fs.writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
      await migrate(db, { migrationsFolder: folder });
      fs.rmSync(folder, { recursive: true, force: true });
    };
    await upgrade(upToTag);
    return { client, upgrade };
  }
  const tableSecurity = (client: PGlite) =>
    rows<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      client,
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' order by c.relname`,
    );

  it("turns on row-level security for every app table, takes the Data API roles' rights away and keeps the rows", async () => {
    const { client, upgrade } = await migrated("0027_");
    // Supabase's Data API roles, with the rights Supabase gives them by default.
    await client.exec(`create role anon; create role authenticated`);
    await client.exec(`grant all on all tables in schema public to anon, authenticated`);
    await client.exec(`insert into hotels (name) values ('Taj')`);
    await upgrade();

    const tables = await tableSecurity(client);
    expect(tables.length).toBe(17);
    for (const t of tables) expect(t).toMatchObject({ relrowsecurity: true, relforcerowsecurity: false });
    for (const role of ["anon", "authenticated"]) {
      const granted = await rows(client, `select table_name from information_schema.role_table_grants where grantee = '${role}' and table_schema = 'public'`);
      expect(granted).toEqual([]);
    }
    // The table owner (the app) still reads and writes as before.
    expect(await rows(client, "select name from hotels")).toEqual([{ name: "Taj" }]);
    await client.exec(`insert into hotels (name) values ('Leela')`);
    expect(Number((await rows<{ n: number }>(client, "select count(*)::int as n from hotels"))[0].n)).toBe(2);
  });

  it("runs on a database without the Data API roles (local and test databases)", async () => {
    const { client } = await migrated();
    const tables = await tableSecurity(client);
    expect(tables.length).toBe(17);
    for (const t of tables) expect(t.relrowsecurity).toBe(true);
  });
});

describe("drizzle migrator on an existing database", () => {
  it("applies the newest migrations to a database migrated up to older ones (as production is upgraded)", async () => {
    const { drizzle } = await import("drizzle-orm/pglite");
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    const os = await import("node:os");
    const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
    // A copy of the migrations folder up to (and including) migration `tag`.
    const upTo = (tag: string) => {
      const entries = journal.entries.slice(0, journal.entries.findIndex((e) => e.tag.startsWith(tag)) + 1);
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "mig-"));
      fs.mkdirSync(path.join(folder, "meta"));
      for (const e of entries) fs.copyFileSync(path.join(dir, `${e.tag}.sql`), path.join(folder, `${e.tag}.sql`));
      fs.writeFileSync(path.join(folder, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
      return { folder, n: entries.length };
    };
    const at0019 = upTo("0019_");
    const at0020 = upTo("0020_");

    const client = new PGlite();
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: at0019.folder });
    const count = async () => Number((await rows<{ n: number }>(client, "select count(*)::int as n from drizzle.__drizzle_migrations"))[0].n);
    expect(await count()).toBe(at0019.n);
    // 0020 on data as production has it: party rooms, party sizes, one arrival answer per party.
    await client.exec(`insert into rooms (label, extra_beds) values ('1', 0), ('7', 0)`);
    await client.exec(`insert into guests (first_name, last_name, last_name_normalized, party_name, party_size, is_kid, extra_bed, arrival_flight, arrival_at, arrival_self_arranged) values
      ('Ram', 'Jay', 'jay', 'Ram''s family', 4, false, false, 'EK 544', '2026-12-07T22:05:00Z', false),
      ('Divya', 'Jay', 'jay', 'ram''s  FAMILY', null, false, false, null, null, false),
      ('Tara', 'Jay', 'jay', 'Ram''s family', null, true, false, null, null, false),
      ('Sahana', 'Naresh', 'naresh', 'Naresh', 2, false, true, null, null, true),
      ('Lone', 'Guest', 'guest', null, null, false, false, null, null, false)`);
    await client.exec(`insert into party_rooms (party_key, occupants, people, extra_bed, room_label) values
      ('ram''s family', 'Ram Jay, Divya Jay & Tara Jay', 3, true, '7')`);
    await migrate(db, { migrationsFolder: at0020.folder });
    expect(await count()).toBe(at0020.n);
    const g = await rows<{ first_name: string; id: string; room_label: string | null; rooms_with: string[]; needs_extra_bed: boolean; party_adults: number | null; party_kids: number | null; arrival_flight: string | null; arrival_self_arranged: boolean; arrival_by: string | null }>(
      client,
      "select first_name, id, room_label, rooms_with, needs_extra_bed, party_adults, party_kids, arrival_flight, arrival_self_arranged, arrival_by from guests order by first_name",
    );
    const by = (n: string) => g.find((x) => x.first_name === n)!;
    const id = (n: string) => by(n).id;
    // Party room → the room-list room, "rooms with" each other, the extra bed as a need.
    expect(by("Ram")).toMatchObject({ room_label: "7", rooms_with: [id("Divya"), id("Tara")].sort(), needs_extra_bed: true });
    expect(by("Tara")).toMatchObject({ room_label: "7", needs_extra_bed: true });
    expect(by("Lone")).toMatchObject({ room_label: null, rooms_with: [], needs_extra_bed: false, party_adults: null });
    expect(by("Sahana")).toMatchObject({ room_label: null, needs_extra_bed: true, party_adults: 2, party_kids: 0 });
    // Party size → adults / kids, the same for every member.
    expect(["Ram", "Divya", "Tara"].map((n) => [by(n).party_adults, by(n).party_kids])).toEqual([[4, 0], [4, 0], [4, 0]]);
    // The party's one arrival answer is copied to its members, given by Ram.
    expect(["Ram", "Divya", "Tara"].map((n) => [by(n).arrival_flight, by(n).arrival_by])).toEqual([["EK 544", id("Ram")], ["EK 544", id("Ram")], ["EK 544", id("Ram")]]);
    expect(by("Sahana")).toMatchObject({ arrival_self_arranged: true, arrival_by: id("Sahana") });
    expect(by("Lone").arrival_by).toBeNull();
    // Retired: party rooms and the per-guest room columns.
    expect(await rows(client, "select 1 from information_schema.tables where table_name = 'party_rooms'")).toEqual([]);
    const cols = (await rows<{ column_name: string }>(client, "select column_name from information_schema.columns where table_name = 'guests'")).map((c) => c.column_name);
    for (const c of ["room_number", "roommates", "party_size", "extra_bed"]) expect(cols).not.toContain(c);
    expect(await rows(client, "select key from data_versions where key = 'party_rooms'")).toEqual([]);

    // 0021: the extra bed is the room's (rooms.extra_bed_needed, null = automatic); the guest need and rooms.max_kids
    // go; the database no longer refuses a full room. 0022: "arranged with the hotel" (rooms.extra_beds) goes too.
    await client.exec(`update rooms set extra_beds = 1 where label = '7'`);
    await migrate(db, { migrationsFolder: dir });
    expect(await count()).toBe(journal.entries.length);
    expect(await rows(client, "select label, extra_bed_needed, max_adults from rooms order by label")).toEqual([
      { label: "1", extra_bed_needed: null, max_adults: 2 },
      { label: "7", extra_bed_needed: null, max_adults: 2 },
    ]);
    const guestCols = (await rows<{ column_name: string }>(client, "select column_name from information_schema.columns where table_name = 'guests'")).map((c) => c.column_name);
    expect(guestCols).not.toContain("needs_extra_bed");
    const roomCols = (await rows<{ column_name: string }>(client, "select column_name from information_schema.columns where table_name = 'rooms'")).map((c) => c.column_name);
    expect(roomCols).not.toContain("max_kids");
    expect(roomCols).not.toContain("extra_beds");
    await client.exec(`update guests set room_label = '7'`);
    expect(Number((await rows<{ n: number }>(client, "select count(*)::int as n from guests where room_label = '7'"))[0].n)).toBe(5);
    for (const f of [at0019.folder, at0020.folder]) fs.rmSync(f, { recursive: true, force: true });
  });
});
