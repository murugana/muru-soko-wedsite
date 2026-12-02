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
