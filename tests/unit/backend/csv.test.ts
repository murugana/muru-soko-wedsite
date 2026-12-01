import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCsv } from "@/server/csv";
import { parseGuestCsv } from "@/server/guests";

describe("parseCsv", () => {
  it("handles quoted fields with commas, escaped quotes and newlines", () => {
    const rows = parseCsv('a,b,c\n"x, y","say ""hi""","line1\nline2"\r\n1,,3\n');
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["x, y", 'say "hi"', "line1\nline2"],
      ["1", "", "3"],
    ]);
  });

  it("skips blank lines and strips a BOM", () => {
    expect(parseCsv("﻿a,b\n\n1,2\n   \n")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("handles a last line without newline", () => {
    expect(parseCsv("a\nb")).toEqual([["a"], ["b"]]);
  });
});

describe("parseGuestCsv", () => {
  it("parses the sample file", () => {
    const csv = fs.readFileSync(path.resolve("content/seed/guests.sample.csv"), "utf8");
    const { rows, errors } = parseGuestCsv(csv);
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(3);
    expect(rows[1].values).toMatchObject({
      firstName: "Test",
      lastName: "Guest",
      lastNameNormalized: "guest",
      phoneLast4: "0000",
      role: "guest",
      tags: ["family"],
      stayingOnProperty: true,
      roommates: "Sample Roommate",
      checkIn: "2026-12-08",
    });
    expect(rows[2].values.stayingOnProperty).toBe(false);
  });

  it("supports quoted tags and notes containing commas", () => {
    const csv =
      'firstName,lastName,phone,role,tags,hotelName,stayingOnProperty,roomNumber,roommates,checkIn,checkOut,accommodationNotes\n' +
      'Priya,Raman,+91 98400 12345,,"family, bride-side","Hotel, Chennai",no,12,"A, B",2026-12-08,2026-12-11,"Late arrival, 2am"\n';
    const { rows, errors } = parseGuestCsv(csv);
    expect(errors).toEqual([]);
    expect(rows[0].values).toMatchObject({
      tags: ["family", "bride-side"],
      hotelName: "Hotel, Chennai",
      roommates: "A, B",
      accommodationNotes: "Late arrival, 2am",
      phoneLast4: "2345",
      role: "guest",
      roleGiven: false,
    });
  });

  it("reports row errors and missing columns", () => {
    expect(parseGuestCsv("firstName,phone\nA,1234").errors[0]).toMatch(/lastName/i);
    const { rows, errors } = parseGuestCsv(
      "firstName,lastName,phone,role,stayingOnProperty,checkIn\nA,B,12,boss,maybe,12/08/2026\nC,D,5555,,,\n",
    );
    expect(rows).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Row 2/);
    expect(errors[0]).toMatch(/phone/);
    expect(errors[0]).toMatch(/role/);
    expect(errors[0]).toMatch(/stayingOnProperty/);
    expect(errors[0]).toMatch(/checkIn/);
  });
});
