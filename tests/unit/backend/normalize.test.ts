import { describe, expect, it } from "vitest";
import {
  lastNameLoginForms,
  lastNameWords,
  matchLastNameForLogin,
  normalizeLastName,
  parseTags,
  phoneLast4,
  slugify,
  uniqueSlug,
} from "@/server/normalize";

describe("last-name login forms (two-part surnames)", () => {
  it("splits words on spaces and hyphens, normalising each; apostrophes and dots stay inside a word", () => {
    expect(lastNameWords("Viswanathan Thattamparambil")).toEqual(["viswanathan", "thattamparambil"]);
    expect(lastNameWords("  García-Márquez ")).toEqual(["garcia", "marquez"]);
    expect(lastNameWords("Smith – Jones")).toEqual(["smith", "jones"]);
    expect(lastNameWords("O'Brien   St. John")).toEqual(["obrien", "st", "john"]);
    expect(lastNameWords("Guest")).toEqual(["guest"]);
    expect(lastNameWords(" - ")).toEqual([]);
  });

  it("single-word surnames have exactly today's one form", () => {
    expect([...lastNameLoginForms("Guest")]).toEqual(["guest"]);
    expect([...lastNameLoginForms("O’Brien")]).toEqual(["obrien"]);
  });

  it("two words: the full name and each word", () => {
    expect([...lastNameLoginForms("Viswanathan Thattamparambil")].sort()).toEqual(
      ["thattamparambil", "viswanathan", "viswanathanthattamparambil"].sort(),
    );
  });

  it("three words: every contiguous run, but not a non-contiguous pair", () => {
    const forms = lastNameLoginForms("de la Cruz");
    expect([...forms].sort()).toEqual(["cruz", "de", "dela", "delacruz", "la", "lacruz"].sort());
    expect(forms.has("decruz")).toBe(false);
  });

  it.each([
    ["Viswanathan Thattamparambil", "Viswanathan Thattamparambil", "exact"],
    ["viswanathan-thattamparambil", "Viswanathan Thattamparambil", "exact"],
    ["  VISWANATHANTHATTAMPARAMBIL ", "Viswanathan Thattamparambil", "exact"],
    ["Thattamparambil", "Viswanathan Thattamparambil", "part"],
    ["viswanathan", "Viswanathan Thattamparambil", "part"],
    ["  Viswanathan  ", "Viswanathan Thattamparambil", "part"],
    ["Marquez", "García-Márquez", "part"],
    ["GARCIA", "García Márquez", "part"],
    ["la cruz", "de la Cruz", "part"],
    ["De La", "de la Cruz", "part"],
    ["Guest", "Guest", "exact"],
    ["Viswa", "Viswanathan Thattamparambil", null],
    ["Thattam", "Viswanathan Thattamparambil", null],
    ["Thattamparambil Viswanathan", "Viswanathan Thattamparambil", null],
    ["de Cruz", "de la Cruz", null],
    ["Gues", "Guest", null],
    ["", "Guest", null],
  ] as const)("typed %j vs %j → %s", (typed, stored, expected) => {
    expect(matchLastNameForLogin(normalizeLastName(typed), stored)).toBe(expected);
  });
});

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
