import type { GuestProfile, WeddingEvent } from "@/lib/types";

let n = 0;
export function makeEvent(over: Partial<WeddingEvent> = {}): WeddingEvent {
  n += 1;
  return {
    id: `ev-${n}`,
    slug: `event-${n}`,
    title: `Event ${n}`,
    description: "",
    category: "social",
    venueName: "Lawn",
    venueAddress: null,
    mapUrl: null,
    onProperty: true,
    startsAt: "2026-12-09T04:00:00.000Z",
    endsAt: null,
    dressCode: null,
    audience: [],
    reminderMinutesBefore: null,
    reminderSentAt: null,
    published: true,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
    ...over,
  };
}

export function makeGuest(over: Partial<GuestProfile> = {}, stayingOnProperty = true): GuestProfile {
  return {
    id: "g1",
    firstName: "Test",
    lastName: "Guest",
    role: "guest",
    invitations: [],
    partyName: null,
    partySize: null,
    partyAdults: null,
    partyKids: null,
    accommodation: {
      hotelName: "Fortune Beach Resort, ECR Chennai",
      stayingOnProperty,
      roomNumber: "214",
      roommates: null,
      checkIn: "2026-12-08",
      checkOut: "2026-12-11",
      extraBed: false,
      notes: null,
    },
    arrival: null,
    arrivalSelfArranged: false,
    ...over,
  };
}

/** IST wall-clock → UTC ISO, for readable fixtures. */
export const ist = (local: string) => new Date(`${local}+05:30`).toISOString();
