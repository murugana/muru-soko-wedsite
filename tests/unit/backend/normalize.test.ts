import { describe, expect, it } from "vitest";
import { normalizeLastName, parseTags, phoneLast4, slugify, uniqueSlug } from "@/server/normalize";

describe("normalizeLastName", () => {
  it.each([
    ["  Guest ", "guest"],
    ["GUEST", "guest"],
    ["Núñez", "nunez"],
    ["Van der Berg", "vanderberg"],
    ["Smith-Jones", "smithjones"],
    ["O'Brien", "obrien"],
    ["O’Brien", "obrien"],
    ["Müller", "muller"],
    ["St. John", "stjohn"],
  ])("%s → %s", (input, expected) => {
    expect(normalizeLastName(input)).toBe(expected);
  });

  it("treats differently formatted names as equal", () => {
    expect(normalizeLastName("de la Cruz")).toBe(normalizeLastName("DeLaCruz"));
  });
});

describe("phoneLast4", () => {
  it("returns the last four digits ignoring formatting", () => {
    expect(phoneLast4("+1 (206) 555-1234")).toBe("1234");
    expect(phoneLast4("+91 98765 43210")).toBe("3210");
  });
  it("returns null with fewer than four digits", () => {
    expect(phoneLast4("12-3")).toBeNull();
  });
});

describe("slugify / uniqueSlug", () => {
  it("creates URL-safe slugs", () => {
    expect(slugify("Muhurtham – The Wedding Ceremony")).toBe("muhurtham-the-wedding-ceremony");
    expect(slugify("Mehendi & Sangeet")).toBe("mehendi-and-sangeet");
    expect(slugify("Café Brunch!!")).toBe("cafe-brunch");
    expect(slugify("!!!")).toBe("event");
  });
  it("limits length without trailing dashes", () => {
    const s = slugify("a ".repeat(100));
    expect(s.length).toBeLessThanOrEqual(60);
    expect(s.endsWith("-")).toBe(false);
  });
  it("appends a counter when taken", () => {
    expect(uniqueSlug("dinner", [])).toBe("dinner");
    expect(uniqueSlug("dinner", ["dinner"])).toBe("dinner-2");
    expect(uniqueSlug("dinner", ["dinner", "dinner-2", "dinner-3"])).toBe("dinner-4");
  });
});

describe("parseTags", () => {
  it("splits on ; , | and lowercases/dedupes", () => {
    expect(parseTags("Family; friends,FAMILY | bride-side")).toEqual(["family", "friends", "bride-side"]);
    expect(parseTags("")).toEqual([]);
    expect(parseTags(null)).toEqual([]);
  });
});
