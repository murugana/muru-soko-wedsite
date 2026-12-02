import fs from "node:fs";
import path from "node:path";

/** Couple-requested copy changes that must not creep back into content/. */
const FORBIDDEN = ["Fortune ECR", "Kolam"];

function files(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(json|md|csv|tsv)$/.test(e.name) ? [p] : [];
  });
}

describe("content/ copy", () => {
  const all = files(path.join(process.cwd(), "content"));

  it("finds the content files", () => {
    expect(all.length).toBeGreaterThan(5);
  });

  for (const word of FORBIDDEN) {
    it(`never mentions "${word}"`, () => {
      const hits = all.filter((f) => fs.readFileSync(f, "utf8").toLowerCase().includes(word.toLowerCase()));
      expect(hits.map((f) => path.relative(process.cwd(), f))).toEqual([]);
    });
  }
});
