import { describe, expect, it } from "vitest";
import { partyRoomSchema, partyRoomsBodySchema, partyRoomsItemSchema } from "@/server/party-rooms";

describe("party rooms procedure schema", () => {
  it("accepts named room fields, all optional", () => {
    expect(partyRoomSchema.safeParse({}).success).toBe(true);
    expect(
      partyRoomSchema.safeParse({
        roomNumber: "214",
        occupants: "Ram, Priya + 2 kids",
        people: 4,
        extraBed: true,
        hotelName: null,
        checkIn: "2026-12-08",
        checkOut: "2026-12-11",
        notes: "Sea view",
      }).success,
    ).toBe(true);
  });

  it("rejects unknown fields, bad numbers and dates, check-out before check-in", () => {
    const issues = (v: unknown) => partyRoomSchema.safeParse(v).error?.issues.map((i) => [i.path.join("."), i.code]);
    expect(issues({ roomNo: "214" })).toEqual([["", "unrecognized_keys"]]);
    expect(partyRoomSchema.safeParse({ people: 0 }).success).toBe(false);
    expect(partyRoomSchema.safeParse({ people: 2.5 }).success).toBe(false);
    expect(partyRoomSchema.safeParse({ people: "2" }).success).toBe(false);
    expect(partyRoomSchema.safeParse({ extraBed: "yes" }).success).toBe(false);
    expect(partyRoomSchema.safeParse({ checkIn: "Dec 8" }).success).toBe(false);
    expect(partyRoomSchema.safeParse({ roomNumber: "x".repeat(21) }).success).toBe(false);
    expect(issues({ checkIn: "2026-12-10", checkOut: "2026-12-08" })).toEqual([["checkOut", "custom"]]);
  });

  it("party item needs a party name and a list of at most 20 rooms", () => {
    expect(partyRoomsItemSchema.safeParse({ partyName: "The Sharmas", rooms: [] }).success).toBe(true);
    expect(partyRoomsItemSchema.safeParse({ partyName: "  ", rooms: [] }).success).toBe(false);
    expect(partyRoomsItemSchema.safeParse({ partyName: "The Sharmas" }).success).toBe(false);
    expect(partyRoomsItemSchema.safeParse({ partyName: "The Sharmas", rooms: Array(21).fill({}) }).success).toBe(false);
  });

  it("body: 1–200 parties, optional dryRun, nothing else", () => {
    expect(partyRoomsBodySchema.safeParse({ parties: [{}], dryRun: true }).success).toBe(true);
    expect(partyRoomsBodySchema.safeParse({ parties: [] }).success).toBe(false);
    expect(partyRoomsBodySchema.safeParse({ parties: Array(201).fill({}) }).success).toBe(false);
    expect(partyRoomsBodySchema.safeParse({ parties: [{}], dryRun: "yes" }).success).toBe(false);
    expect(partyRoomsBodySchema.safeParse({ parties: [{}], guests: [] }).success).toBe(false);
  });
});
