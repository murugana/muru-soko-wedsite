/** Row → API type mappers. */
import type { Arrival, BroadcastNotification, Departure, GuestProfile, GuestRecord, Hotel, WeddingEvent } from "@/lib/types";
import type { EventRow, GuestRow, HotelRow, NotificationRow } from "./db/schema";

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

export function toHotel(h: HotelRow): Hotel {
  return {
    id: h.id,
    name: h.name,
    address: h.address,
    mapUrl: h.mapUrl,
    latitude: h.latitude,
    longitude: h.longitude,
    phone: h.phone,
    venueTravel: h.venueTravel,
    venueDirectionsUrl: h.venueDirectionsUrl,
  };
}

export function toGuestProfile(g: GuestRow, hotel: HotelRow | null = null): GuestProfile {
  return {
    id: g.id,
    firstName: g.firstName,
    lastName: g.lastName,
    role: g.role,
    invitations: g.invitations ?? [],
    partyName: g.partyName,
    partySize: g.partyAdults == null && g.partyKids == null ? null : (g.partyAdults ?? 0) + (g.partyKids ?? 0) || null,
    partyAdults: g.partyAdults ?? null,
    partyKids: g.partyKids ?? null,
    accommodation: {
      hotelName: g.hotelName,
      hotel: hotel ? toHotel(hotel) : null,
      stayingOnProperty: g.stayingOnProperty,
      room: g.roomLabel,
      checkIn: g.checkIn,
      checkOut: g.checkOut,
      notes: g.accommodationNotes,
    },
    // The guest's answer, whoever gave it (arrival_by). A flight wins if both are ever set.
    arrival: toArrival(g),
    arrivalSelfArranged: !toArrival(g) && !!g.arrivalSelfArranged,
    departure: toDeparture(g),
    kid: !!g.kid,
    welcomePending: !!g.welcomePending,
  };
}

/** The stored arrival details, or null when not (fully) entered. */
export function toArrival(g: Pick<GuestRow, "arrivalFlight" | "arrivalAt" | "arrivalUpdatedAt">): Arrival | null {
  if (!g.arrivalFlight || !g.arrivalAt) return null;
  return { flightNumber: g.arrivalFlight, arrivalAt: g.arrivalAt.toISOString(), updatedAt: iso(g.arrivalUpdatedAt) };
}

/** The stored departure, or null when nothing is entered. A flight counts only with both its number and time. */
export function toDeparture(g: Pick<GuestRow, "leaveAt" | "departureFlight" | "departureAt" | "departureUpdatedAt">): Departure | null {
  const flight = g.departureFlight && g.departureAt ? { flightNumber: g.departureFlight, departureAt: g.departureAt.toISOString() } : { flightNumber: null, departureAt: null };
  if (!g.leaveAt && !flight.flightNumber) return null;
  return { leaveAt: iso(g.leaveAt), ...flight, updatedAt: iso(g.departureUpdatedAt) };
}

export function toGuestRecord(g: GuestRow, pushSubscriptions = 0, hotel: HotelRow | null = null): GuestRecord {
  return {
    ...toGuestProfile(g, hotel),
    arrivalBy: g.arrivalBy ?? null,
    signupCodeId: g.signupCodeId ?? null,
    phone: g.phone,
    floorNeed: g.floorNeed === "ground" || g.floorNeed === "first" ? g.floorNeed : null,
    separateBeds: !!g.separateBeds,
    roomsWith: g.roomsWith ?? [],
    noHotel: !!g.noHotel,
    attendingEventIds: g.attendingEventIds ?? null,
    needsTransport: g.needsTransport ?? null,
    needsReturnTransport: g.needsReturnTransport ?? null,
    createdAt: g.createdAt.toISOString(),
    lastLoginAt: iso(g.lastLoginAt),
    pushSubscriptions,
  };
}

export function toWeddingEvent(e: EventRow): WeddingEvent {
  return {
    id: e.id,
    slug: e.slug,
    title: e.title,
    description: e.description,
    category: e.category,
    venueName: e.venueName,
    venueAddress: e.venueAddress,
    mapUrl: e.mapUrl,
    onProperty: e.onProperty,
    startsAt: e.startsAt.toISOString(),
    endsAt: iso(e.endsAt),
    dressCode: e.dressCode,
    audience: e.audience ?? [],
    reminderMinutesBefore: e.reminderMinutesBefore,
    reminderSentAt: iso(e.reminderSentAt),
    published: e.published,
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
  };
}

export function toNotification(n: NotificationRow): BroadcastNotification {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    url: n.url,
    kind: n.kind,
    eventId: n.eventId,
    audience: n.audience ?? [],
    sentAt: n.sentAt.toISOString(),
    recipients: n.recipients,
  };
}
