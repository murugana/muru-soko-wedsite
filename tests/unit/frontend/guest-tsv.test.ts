import fs from "node:fs";
import path from "node:path";
import { displayValue, GUEST_TSV_HEADER, parseGuestTsv, splitTsv } from "@/lib/guest-tsv";
import { GUEST_UPSERT_FIELDS } from "@/lib/types";

const T = "\t";
const rows = (...lines: string[][]) => lines.map((l) => l.join(T)).join("\n");

describe("splitTsv", () => {
  it("splits on tabs only — commas and single quotes are text", () => {
    expect(splitTsv(`a${T}b, c${T}it's\n1${T}${T}3`)).toEqual([
      ["a", "b, c", "it's"],
      ["1", "", "3"],
    ]);
  });

  it("unquotes spreadsheet-quoted cells (line breaks, tabs, doubled quotes)", () => {
    expect(splitTsv(`"line1\nline2"${T}"say ""hi"""${T}"a${T}b"\r\nx${T}y${T}z`)).toEqual([
      ["line1\nline2", 'say "hi"', `a${T}b`],
      ["x", "y", "z"],
    ]);
  });

  it("keeps a quote that does not wrap the whole cell", () => {
    expect(splitTsv(`"The Boss" Lodge${T}5"`)).toEqual([['"The Boss" Lodge', '5"']]);
  });

  it("drops blank lines, a BOM and keeps trailing empty cells", () => {
    expect(splitTsv(`﻿a${T}b\n\n${T}\n1${T}\n`)).toEqual([
      ["a", "b"],
      ["1", ""],
    ]);
  });
});

describe("parseGuestTsv", () => {
  it("maps headers case-insensitively to the parameters and converts values", () => {
    const text = rows(
      ["FirstName", "last name", "PHONE", "invitations", "hotelName", "stayingOnProperty", "extra_bed", "partySize", "role", "roomNumber"],
      ["Asha", "Raman", "+91 98400 12345", "mehendi; Marriage, all", "Fortune Beach Resort, ECR Chennai", "Yes", "no", "3", "Admin", "12"],
    );
    const r = parseGuestTsv(text);
    expect(r.error).toBeNull();
    expect(r.fields).toEqual(["firstName", "lastName", "phone", "invitations", "hotelName", "stayingOnProperty", "extraBed", "partySize", "role", "roomNumber"]);
    expect(r.guests).toEqual([
      {
        firstName: "Asha",
        lastName: "Raman",
        phone: "+91 98400 12345",
        invitations: ["mehendi", "marriage", "all"],
        hotelName: "Fortune Beach Resort, ECR Chennai",
        stayingOnProperty: true,
        extraBed: false,
        partySize: 3,
        role: "admin",
        roomNumber: "12",
      },
    ]);
  });

  it("empty cell = leave unchanged (omitted); '-' = clear (null)", () => {
    const r = parseGuestTsv(rows(["lastName", "phone", "roomNumber", "invitations", "extraBed", "notes"], ["Raman", "2345", "", "-", "-", " "]));
    expect(r.guests).toEqual([{ lastName: "Raman", phone: "2345", invitations: null, extraBed: null }]);
  });

  it("booleans: yes/no/true/false/y/n/1/0; anything else is passed through for the server to reject", () => {
    const r = parseGuestTsv(rows(["lastName", "phone", "stayingOnProperty", "extraBed", "partySize"], ["A", "1111", "TRUE", "0", "two"], ["B", "2222", "n", "maybe", "2.5"]));
    expect(r.guests).toEqual([
      { lastName: "A", phone: "1111", stayingOnProperty: true, extraBed: false, partySize: "two" },
      { lastName: "B", phone: "2222", stayingOnProperty: false, extraBed: "maybe", partySize: "2.5" },
    ]);
  });

  it("rejects unknown, repeated or missing key headers and extra cells", () => {
    expect(parseGuestTsv(rows(["lastName", "phone", "hotel"], ["A", "1111", "X"])).error).toMatch(/Unknown column "hotel"/);
    expect(parseGuestTsv("lastName,phone\nA,1111").error).toMatch(/separated by tabs/);
    expect(parseGuestTsv(rows(["lastName", "phone", "Phone"], ["A", "1", "2"])).error).toMatch(/appears twice/);
    expect(parseGuestTsv(rows(["firstName", "lastName"], ["A", "B"])).error).toMatch(/needs the column phone/);
    expect(parseGuestTsv(rows(["lastName", "phone"])).error).toMatch(/no rows/);
    expect(parseGuestTsv(rows(["lastName", "phone"], ["A", "1111", "extra"])).error).toMatch(/Row 1 has more cells/);
    expect(parseGuestTsv("  \n").error).toMatch(/Paste the rows/);
  });

  it("accepts the old tags header (and Invitation) as invitations", () => {
    expect(parseGuestTsv(rows(["lastName", "phone", "tags"], ["A", "1111", "mehendi"])).guests).toEqual([{ lastName: "A", phone: "1111", invitations: ["mehendi"] }]);
    expect(parseGuestTsv(rows(["lastName", "phone", "Invitation"], ["A", "1111", "all"])).fields).toEqual(["lastName", "phone", "invitations"]);
  });

  it("accepts the old accommodationNotes header as notes", () => {
    expect(parseGuestTsv(rows(["lastName", "phone", "accommodationNotes"], ["A", "1111", "Late, 2am"])).guests).toEqual([{ lastName: "A", phone: "1111", notes: "Late, 2am" }]);
  });

  it("the documented sample file uses exactly the parameter names", () => {
    const sample = fs.readFileSync(path.resolve("content/seed/guests.sample.tsv"), "utf8");
    expect(sample.split("\n")[0]).toBe(GUEST_TSV_HEADER);
    expect(GUEST_TSV_HEADER.split(T)).toEqual(GUEST_UPSERT_FIELDS.filter((f) => f !== "partySize")); // size = adults + kids
    const r = parseGuestTsv(sample);
    expect(r.error).toBeNull();
    expect(r.guests).toHaveLength(4);
    expect(r.guests[0].hotelName).toBe("Fortune Beach Resort, ECR Chennai");
    // Arrival columns: a flight with an IST wall-clock time, and "making our own way".
    expect(r.guests[2]).toMatchObject({ arrivalFlight: "EK 544", arrivalAt: "2026-12-08 03:35" });
    expect(r.guests[2]).not.toHaveProperty("arrivalSelfArranged");
    expect(r.guests[3]).toMatchObject({ arrivalSelfArranged: true });
    expect(r.guests[3]).not.toHaveProperty("arrivalFlight");
  });

  it("parses the arrival columns (yes/no, clear with -)", () => {
    const r = parseGuestTsv(
      ["lastName\tphone\tarrivalFlight\tarrivalAt\tarrival_self_arranged", "Raman\t1234\tek 544\t2026-12-08 03:35\tno", "Iyer\t5678\t-\t\tyes"].join("\n"),
    );
    expect(r.error).toBeNull();
    expect(r.fields).toEqual(["lastName", "phone", "arrivalFlight", "arrivalAt", "arrivalSelfArranged"]);
    expect(r.guests).toEqual([
      { lastName: "Raman", phone: "1234", arrivalFlight: "ek 544", arrivalAt: "2026-12-08 03:35", arrivalSelfArranged: false },
      { lastName: "Iyer", phone: "5678", arrivalFlight: null, arrivalSelfArranged: true },
    ]);
  });
});

describe("displayValue", () => {
  it("formats preview cells", () => {
    expect(displayValue(undefined)).toBe("");
    expect(displayValue(null)).toBe("(cleared)");
    expect(displayValue([])).toBe("(none)");
    expect(displayValue(["a", "b"])).toBe("a, b");
    expect(displayValue(true)).toBe("yes");
    expect(displayValue(3)).toBe("3");
  });
});
