/**
 * drizzle's migrator applies a migration only if its journal `when` is later than the last applied migration's. A
 * migration with an older `when` than the one before it is silently skipped on an existing database (it happened:
 * 0013_rooms was skipped in production). Keep the journal in order and complete.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const dir = path.join(process.cwd(), "drizzle");
const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8")) as { entries: { idx: number; when: number; tag: string }[] };

describe("drizzle migration journal", () => {
  it("lists every migration file, in order", () => {
    const files = fs.readdirSync(dir).filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort().map((f) => f.replace(/\.sql$/, ""));
    expect(journal.entries.map((e) => e.tag)).toEqual(files);
    expect(journal.entries.map((e) => e.idx)).toEqual(files.map((_, i) => i));
  });

  it("has strictly increasing `when` timestamps (an older one would be skipped on existing databases)", () => {
    for (let i = 1; i < journal.entries.length; i++) {
      const [prev, cur] = [journal.entries[i - 1], journal.entries[i]];
      expect(cur.when, `${cur.tag} must have a later "when" than ${prev.tag}`).toBeGreaterThan(prev.when);
    }
  });
});
